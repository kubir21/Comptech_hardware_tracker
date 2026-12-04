import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, type Db } from "@/db/client";
import { jobProofs, jobs, users, type Job } from "@/db/schema";
import { env } from "@/lib/env";
import { enqueue } from "@/lib/outbox";
import type { SessionUser } from "@/lib/auth/session";

/**
 * All job reads and writes go through here so access rules live in one place:
 * admins see everything, an engineer sees only jobs assigned to them, and a
 * job that is not theirs is indistinguishable from one that does not exist.
 */
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type NewJobInput = {
  type: "delivery" | "repair";
  clientId?: string | null;
  clientName: string;
  clientPhone: string;
  address: string;
  siteLat: number;
  siteLng: number;
  hardwareDetails: string;
  assignedTo: string;
};

export function formatJobCode(year: number, n: number): string {
  return `CMP-${year}-${String(n).padStart(4, "0")}`;
}

// One atomic upsert: the counter restarts each IST calendar year and two
// concurrent creations can never receive the same number.
async function nextJobCode(tx: Tx): Promise<string> {
  const result = await tx.execute<{ year: number; last_value: number }>(sql`
    insert into job_counters (year, last_value)
    values ((extract(year from (now() at time zone 'Asia/Kolkata')))::int, 1)
    on conflict (year) do update set last_value = job_counters.last_value + 1
    returning year, last_value
  `);
  const row = result.rows[0];
  return formatJobCode(Number(row.year), Number(row.last_value));
}

export function mapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat},${lng}`;
}

export async function createJob(admin: SessionUser, input: NewJobInput): Promise<Job> {
  return db().transaction(async (tx) => {
    const [engineer] = await tx
      .select({ id: users.id, name: users.name, phone: users.phone })
      .from(users)
      .where(and(eq(users.id, input.assignedTo), eq(users.role, "engineer"), eq(users.active, true)));
    if (!engineer) throw new Error("Assigned engineer not found or inactive");

    const jobCode = await nextJobCode(tx);
    const [job] = await tx
      .insert(jobs)
      .values({ ...input, jobCode, createdBy: admin.id })
      .returning();

    const kind = job.type === "delivery" ? "Delivery" : "Repair";
    await enqueue(tx, {
      jobId: job.id,
      kind: "job_assigned",
      toPhone: engineer.phone,
      dedupeKey: `job_assigned:${job.id}`,
      message: [
        `New ${kind.toLowerCase()} job ${job.jobCode}`,
        `Client: ${job.clientName}`,
        `Address: ${job.address}`,
        `Hardware: ${job.hardwareDetails}`,
        `Map: ${mapsUrl(job.siteLat, job.siteLng)}`,
        `Open: ${new URL(`/engineer/jobs/${job.id}`, env().APP_ORIGIN).toString()}`,
      ].join("\n"),
    });
    return job;
  });
}

export type JobFilter = { status?: "assigned" | "arrived" | "completed" };

export async function listJobs(user: SessionUser, filter: JobFilter = {}) {
  const conditions = [];
  if (user.role === "engineer") conditions.push(eq(jobs.assignedTo, user.id));
  if (filter.status) conditions.push(eq(jobs.status, filter.status));
  return db()
    .select({
      id: jobs.id,
      jobCode: jobs.jobCode,
      type: jobs.type,
      status: jobs.status,
      clientName: jobs.clientName,
      address: jobs.address,
      createdAt: jobs.createdAt,
      engineerName: users.name,
    })
    .from(jobs)
    .innerJoin(users, eq(users.id, jobs.assignedTo))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(jobs.createdAt))
    .limit(200);
}

export async function getJobFor(user: SessionUser, id: string) {
  // Reject malformed ids before they reach a uuid column.
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const conditions = [eq(jobs.id, id)];
  if (user.role === "engineer") conditions.push(eq(jobs.assignedTo, user.id));
  const [row] = await db()
    .select({ job: jobs, engineerName: users.name })
    .from(jobs)
    .innerJoin(users, eq(users.id, jobs.assignedTo))
    .where(and(...conditions))
    .limit(1);
  return row ?? null;
}

export async function listEngineers() {
  return db()
    .select({ id: users.id, name: users.name, phone: users.phone })
    .from(users)
    .where(and(eq(users.role, "engineer"), eq(users.active, true)))
    .orderBy(users.name);
}

export async function getProofFor(user: SessionUser, jobId: string) {
  // Ownership is decided by getJobFor, so a proof is never readable on its own.
  const row = await getJobFor(user, jobId);
  if (!row) return null;
  const [proof] = await db().select().from(jobProofs).where(eq(jobProofs.jobId, jobId)).limit(1);
  return proof ?? null;
}
