import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { jobs, whatsappOutbox, workerStatus } from "@/db/schema";
import type { SessionUser } from "@/lib/auth/session";
import { WORKER_ID } from "@/lib/outbox-worker";

/**
 * Admin view of WhatsApp delivery health. Message text is never selected here:
 * OTP rows hold a (wiped or encrypted) code, and admins only need to know that
 * something did not go out, to whom, and why.
 */
// Worker beats every 2 s; a minute of silence means it is down or stuck.
const STALE_AFTER_MS = 60_000;

export type WhatsappHealth = {
  workerSeenAt: Date | null;
  workerStale: boolean;
  whatsappLinked: boolean | null;
  problemCount: number;
};

export async function getWhatsappHealth(now = new Date()): Promise<WhatsappHealth> {
  const [status] = await db().select().from(workerStatus).where(eq(workerStatus.id, WORKER_ID));
  const problems = await db()
    .select({ id: whatsappOutbox.id })
    .from(whatsappOutbox)
    .where(inArray(whatsappOutbox.status, ["failed", "uncertain"]));
  return {
    workerSeenAt: status?.heartbeatAt ?? null,
    workerStale: !status || now.getTime() - status.heartbeatAt.getTime() > STALE_AFTER_MS,
    whatsappLinked: status?.whatsappAuthed ?? null,
    problemCount: problems.length,
  };
}

export const KIND_LABEL: Record<string, string> = {
  job_assigned: "New job to engineer",
  arrival_alert: "Arrival alert",
  otp: "Customer confirmation code",
  receipt_admin: "Receipt to admin",
  receipt_customer: "Receipt to customer",
};

export async function listProblemMessages() {
  return db()
    .select({
      id: whatsappOutbox.id,
      kind: whatsappOutbox.kind,
      status: whatsappOutbox.status,
      toPhone: whatsappOutbox.toPhone,
      lastError: whatsappOutbox.lastError,
      attempts: whatsappOutbox.attempts,
      createdAt: whatsappOutbox.createdAt,
      encrypted: whatsappOutbox.messageEncrypted,
      jobId: whatsappOutbox.jobId,
      jobCode: jobs.jobCode,
    })
    .from(whatsappOutbox)
    .leftJoin(jobs, eq(jobs.id, whatsappOutbox.jobId))
    .where(inArray(whatsappOutbox.status, ["failed", "uncertain"]))
    .orderBy(desc(whatsappOutbox.id))
    .limit(100);
}

export const NOTICES = {
  resent: "Queued to send again.",
  dismissed: "Removed from the list.",
  gone: "That message is no longer waiting for a decision.",
  otp: "Confirmation codes are never resent. The engineer can send a new code.",
  forbidden: "Not allowed.",
} as const;
export type NoticeCode = keyof typeof NOTICES;

export class OutboxAdminError extends Error {
  constructor(readonly code: Exclude<NoticeCode, "resent" | "dismissed">) {
    super(NOTICES[code]);
  }
}

/** One-time codes are never resent: a late or duplicate code helps nobody. */
export const canResend = (kind: string) => kind !== "otp";

/**
 * Queues a fresh copy of a failed or uncertain message and closes the original,
 * so it leaves the problem list. For an uncertain one the admin has accepted that
 * the customer might receive it twice.
 */
export async function resendMessage(admin: SessionUser, id: number): Promise<number> {
  if (admin.role !== "admin") throw new OutboxAdminError("forbidden");
  return db().transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(whatsappOutbox)
      .where(and(eq(whatsappOutbox.id, id), inArray(whatsappOutbox.status, ["failed", "uncertain"])))
      .for("update");
    if (!row) throw new OutboxAdminError("gone");
    if (!canResend(row.kind) || row.messageEncrypted || !row.message) {
      throw new OutboxAdminError("otp");
    }
    const [copy] = await tx
      .insert(whatsappOutbox)
      .values({
        jobId: row.jobId,
        kind: row.kind,
        priority: row.priority,
        toPhone: row.toPhone,
        message: row.message,
        attachmentPath: row.attachmentPath,
        dedupeKey: `${row.dedupeKey}:resend:${randomUUID()}`,
      })
      .returning({ id: whatsappOutbox.id });
    await tx
      .update(whatsappOutbox)
      .set({ status: "cancelled", lastError: `resent by ${admin.name} as message ${copy.id}` })
      .where(eq(whatsappOutbox.id, row.id));
    return copy.id;
  });
}

/** Admin confirms the message reached the person (or no longer matters). */
export async function dismissMessage(admin: SessionUser, id: number): Promise<void> {
  if (admin.role !== "admin") throw new OutboxAdminError("forbidden");
  const rows = await db()
    .update(whatsappOutbox)
    .set({ status: "cancelled", message: "", messageEncrypted: false, lastError: `dismissed by ${admin.name}` })
    .where(and(eq(whatsappOutbox.id, id), inArray(whatsappOutbox.status, ["failed", "uncertain"])))
    .returning({ id: whatsappOutbox.id });
  if (!rows.length) throw new OutboxAdminError("gone");
}
