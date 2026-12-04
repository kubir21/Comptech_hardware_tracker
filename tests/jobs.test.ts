import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db/client";
import { jobs, whatsappOutbox } from "@/db/schema";
import { createJob, formatJobCode, getJobFor, listJobs, type NewJobInput } from "@/lib/jobs";
import { resetDb, makeUser } from "./helpers/db";

let admin: Awaited<ReturnType<typeof makeUser>>;
let asha: Awaited<ReturnType<typeof makeUser>>;
let ravi: Awaited<ReturnType<typeof makeUser>>;

const input = (assignedTo: string, n = 1): NewJobInput => ({
  type: "delivery",
  clientName: `Client ${n}`,
  clientPhone: "+919876500000",
  address: "12 Test Road, New Delhi",
  siteLat: 28.6139,
  siteLng: 77.209,
  hardwareDetails: `Laptop SN-${n}`,
  assignedTo,
});

beforeEach(async () => {
  await resetDb();
  admin = await makeUser("Admin", "+919000000001", "admin");
  asha = await makeUser("Asha", "+919000000002", "engineer");
  ravi = await makeUser("Ravi", "+919000000003", "engineer");
});

describe("createJob", () => {
  it("creates a coded job and queues exactly one engineer message in the same transaction", async () => {
    const job = await createJob(admin, input(asha.id));
    expect(job.jobCode).toMatch(/^CMP-\d{4}-0001$/);
    expect(job.status).toBe("assigned");

    const outbox = await db().select().from(whatsappOutbox);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ kind: "job_assigned", toPhone: asha.phone, status: "pending", jobId: job.id });
    expect(outbox[0].message).toContain(job.jobCode);
    expect(outbox[0].message).toContain(`/engineer/jobs/${job.id}`);
  });

  it("issues unique sequential codes under concurrent creation", async () => {
    const created = await Promise.all(Array.from({ length: 20 }, (_, i) => createJob(admin, input(asha.id, i))));
    const codes = new Set(created.map((j) => j.jobCode));
    expect(codes.size).toBe(20);
    const numbers = created.map((j) => Number(j.jobCode.split("-")[2])).sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it("rolls back the job when the engineer is invalid, leaving no message", async () => {
    await expect(createJob(admin, input(admin.id))).rejects.toThrow();
    expect(await db().select().from(jobs)).toHaveLength(0);
    expect(await db().select().from(whatsappOutbox)).toHaveLength(0);
  });

  it("rejects an inactive engineer", async () => {
    const gone = await makeUser("Gone", "+919000000009", "engineer", { active: false });
    await expect(createJob(admin, input(gone.id))).rejects.toThrow();
  });

  it("formats codes with padding", () => {
    expect(formatJobCode(2026, 7)).toBe("CMP-2026-0007");
    expect(formatJobCode(2026, 12345)).toBe("CMP-2026-12345");
  });
});

describe("access rules", () => {
  it("engineers see only their own jobs; admins see all", async () => {
    const a = await createJob(admin, input(asha.id, 1));
    const r = await createJob(admin, input(ravi.id, 2));

    expect((await listJobs(asha)).map((j) => j.id)).toEqual([a.id]);
    expect((await listJobs(ravi)).map((j) => j.id)).toEqual([r.id]);
    expect((await listJobs(admin)).map((j) => j.id).sort()).toEqual([a.id, r.id].sort());
  });

  it("another engineer's job is indistinguishable from a missing one", async () => {
    const a = await createJob(admin, input(asha.id));
    expect(await getJobFor(ravi, a.id)).toBeNull();
    expect(await getJobFor(ravi, "00000000-0000-0000-0000-000000000000")).toBeNull();
    expect(await getJobFor(asha, a.id)).not.toBeNull();
    expect(await getJobFor(admin, a.id)).not.toBeNull();
  });

  it("malformed ids do not reach the uuid column", async () => {
    expect(await getJobFor(admin, "not-a-uuid")).toBeNull();
    expect(await getJobFor(admin, "1; drop table jobs")).toBeNull();
  });

  it("status filter applies on top of ownership", async () => {
    const a = await createJob(admin, input(asha.id));
    await db().update(jobs).set({ status: "completed" }).where(eq(jobs.id, a.id));
    expect(await listJobs(asha, { status: "assigned" })).toHaveLength(0);
    expect(await listJobs(asha, { status: "completed" })).toHaveLength(1);
    expect(await listJobs(ravi, { status: "completed" })).toHaveLength(0);
  });
});
