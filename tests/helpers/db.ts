import { db } from "@/db/client";
import { jobCounters, jobProofs, jobs, sessions, users, whatsappOutbox, clients, workerStatus } from "@/db/schema";
import { hashPassword } from "@/lib/auth/password";
import type { SessionUser } from "@/lib/auth/session";

export async function resetDb() {
  const d = db();
  await d.delete(whatsappOutbox);
  await d.delete(workerStatus);
  await d.delete(jobProofs);
  await d.delete(jobs);
  await d.delete(clients);
  await d.delete(sessions);
  await d.delete(jobCounters);
  await d.delete(users);
}

export async function makeUser(
  name: string,
  phone: string,
  role: "admin" | "engineer",
  opts: { active?: boolean } = {},
): Promise<SessionUser> {
  const [row] = await db()
    .insert(users)
    .values({ name, phone, role, active: opts.active ?? true, passwordHash: await hashPassword("test-password-1") })
    .returning({ id: users.id, name: users.name, phone: users.phone, role: users.role });
  return row;
}

// ---- Phase 3 helpers -------------------------------------------------------
import { desc, eq } from "drizzle-orm";
import { createJob } from "@/lib/jobs";
import { decryptMessage } from "@/lib/outbox-crypto";

export const SITE = { lat: 28.5494, lng: 77.2519 };

/** A job already checked in, without going through the photo pipeline. */
export async function makeArrivedJob(admin: SessionUser, engineerId: string, clientPhone = "+919810012345") {
  const job = await createJob(admin, {
    type: "delivery",
    clientName: "Sharma Traders",
    clientPhone,
    address: "12 Nehru Place",
    siteLat: SITE.lat,
    siteLng: SITE.lng,
    hardwareDetails: "Laptop SN-1",
    assignedTo: engineerId,
  });
  await db().insert(jobProofs).values({
    jobId: job.id,
    arrivedAt: new Date(),
    arrivalLat: SITE.lat,
    arrivalLng: SITE.lng,
    arrivalAccuracyM: 10,
    distanceM: 0,
    arrivalResult: "verified",
    arrivalCaptureMethod: "camera",
  });
  await db().update(jobs).set({ status: "arrived" }).where(eq(jobs.id, job.id));
  await db().delete(whatsappOutbox); // keep only what the test under way creates
  return job;
}

/** Reads the code the customer would receive, by decrypting the newest queued OTP message. */
export async function latestOtpCode(jobId: string): Promise<string> {
  const [row] = await db()
    .select()
    .from(whatsappOutbox)
    .where(eq(whatsappOutbox.jobId, jobId))
    .orderBy(desc(whatsappOutbox.id))
    .limit(1);
  const text = row.messageEncrypted ? decryptMessage(row.message) : row.message;
  return text.match(/code for job \S+ is (\d{4})\b/)?.[1] ?? "";
}
