import "server-only";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { and, eq, gt, lt, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { jobProofs, jobs } from "@/db/schema";
import { env } from "@/lib/env";
import { getJobFor } from "@/lib/jobs";
import { cancelPending, enqueue } from "@/lib/outbox";
import type { SessionUser } from "@/lib/auth/session";

/**
 * Customer confirmation by WhatsApp one-time code.
 *
 * Threat model: the engineer is the party who benefits from a faked
 * confirmation, so the code only ever travels to the client number the ADMIN
 * entered, the engineer never sees it, and guessing is capped. Four digits is
 * 1 in 10,000 per guess; with 5 attempts per code and 3 codes per job an
 * engineer's best case is 15 guesses (0.15%), and the signature fallback exists
 * for customers without WhatsApp.
 *
 * Storage: only an HMAC of (jobId, code) is kept; the text queued for sending is
 * encrypted (see outbox-crypto). Attempts are claimed with one atomic UPDATE
 * before the comparison, so parallel guesses cannot exceed the limit.
 */
export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_GAP_MS = 60 * 1000;
export const OTP_MAX_SENDS = 3;

export type OtpErrorCode =
  | "not_found"
  | "wrong_state"
  | "too_soon"
  | "send_limit"
  | "already_verified"
  | "no_code"
  | "expired"
  | "locked"
  | "wrong_code";

export class OtpError extends Error {
  constructor(
    readonly code: OtpErrorCode,
    message: string,
    readonly detail: { retryAfterSeconds?: number; attemptsLeft?: number } = {},
  ) {
    super(message);
  }
}

export function generateCode(): string {
  return String(randomInt(0, 10_000)).padStart(4, "0");
}

export function hashOtp(jobId: string, code: string): string {
  return createHmac("sha256", env().OTP_SECRET).update(`${jobId}:${code}`).digest("hex");
}

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
}

async function ownedArrivedJob(engineer: SessionUser, jobId: string) {
  if (engineer.role !== "engineer") throw new OtpError("not_found", "Job not found");
  const found = await getJobFor(engineer, jobId);
  if (!found) throw new OtpError("not_found", "Job not found");
  return found.job;
}

export async function sendOtp(input: { engineer: SessionUser; jobId: string; now?: Date }) {
  const now = input.now ?? new Date();
  const job = await ownedArrivedJob(input.engineer, input.jobId);

  return db().transaction(async (tx) => {
    const [locked] = await tx.select().from(jobs).where(eq(jobs.id, job.id)).for("update");
    if (locked.status !== "arrived") {
      throw new OtpError(
        "wrong_state",
        locked.status === "completed" ? "This job is already completed." : "Check in on arrival first.",
      );
    }
    const [proof] = await tx.select().from(jobProofs).where(eq(jobProofs.jobId, job.id)).for("update");
    if (!proof) throw new OtpError("wrong_state", "Check in on arrival first.");

    if (proof.otpVerified) throw new OtpError("already_verified", "The customer is already verified.");
    if (proof.otpSendCount >= OTP_MAX_SENDS) {
      throw new OtpError("send_limit", "No more codes can be sent for this job. Use the signature instead.");
    }
    if (proof.otpLastSentAt) {
      const wait = OTP_RESEND_GAP_MS - (now.getTime() - proof.otpLastSentAt.getTime());
      if (wait > 0) {
        const seconds = Math.ceil(wait / 1000);
        throw new OtpError("too_soon", `Wait ${seconds} seconds before sending another code.`, {
          retryAfterSeconds: seconds,
        });
      }
    }

    const code = generateCode();
    const expiresAt = new Date(now.getTime() + OTP_TTL_MS);
    const sendCount = proof.otpSendCount + 1;

    await tx
      .update(jobProofs)
      .set({
        otpHash: hashOtp(job.id, code),
        otpExpiresAt: expiresAt,
        otpAttempts: 0,
        otpSendCount: sendCount,
        otpLastSentAt: now,
      })
      .where(eq(jobProofs.jobId, job.id));

    // A new code withdraws any earlier one that has not been sent yet.
    await cancelPending(tx, job.id, "otp", "superseded");
    await enqueue(tx, {
      jobId: job.id,
      kind: "otp",
      toPhone: job.clientPhone,
      priority: 100,
      expiresAt,
      encrypt: true,
      dedupeKey: `otp:${job.id}:${sendCount}`,
      message:
        `Comptech: your ${job.type} confirmation code for job ${job.jobCode} is ${code}. ` +
        `Give it to our engineer to confirm the handover. It is valid for 10 minutes. ` +
        `If you were not expecting this, ignore this message.`,
    });

    return {
      expiresAt,
      sendsLeft: OTP_MAX_SENDS - sendCount,
      resendInSeconds: Math.ceil(OTP_RESEND_GAP_MS / 1000),
    };
  });
}

export async function verifyOtp(input: { engineer: SessionUser; jobId: string; code: string; now?: Date }) {
  const now = input.now ?? new Date();
  const job = await ownedArrivedJob(input.engineer, input.jobId);
  if (job.status !== "arrived") {
    throw new OtpError("wrong_state", job.status === "completed" ? "This job is already completed." : "Check in on arrival first.");
  }
  if (!/^\d{4}$/.test(input.code)) throw new OtpError("wrong_code", "Enter the 4-digit code.");

  // One atomic statement both checks the limits and spends an attempt, so
  // simultaneous guesses cannot slip past the cap.
  const [claimed] = await db()
    .update(jobProofs)
    .set({ otpAttempts: sql`${jobProofs.otpAttempts} + 1` })
    .where(
      and(
        eq(jobProofs.jobId, job.id),
        eq(jobProofs.otpVerified, false),
        isNotNull(jobProofs.otpHash),
        gt(jobProofs.otpExpiresAt, now),
        lt(jobProofs.otpAttempts, OTP_MAX_ATTEMPTS),
      ),
    )
    .returning({ otpHash: jobProofs.otpHash, attempts: jobProofs.otpAttempts });

  if (!claimed) {
    const [p] = await db().select().from(jobProofs).where(eq(jobProofs.jobId, job.id));
    if (p?.otpVerified) throw new OtpError("already_verified", "The customer is already verified.");
    if (!p?.otpHash) throw new OtpError("no_code", "Send a code to the customer first.");
    if (!p.otpExpiresAt || p.otpExpiresAt <= now) throw new OtpError("expired", "That code has expired. Send a new one.");
    throw new OtpError("locked", "Too many wrong attempts. Send a new code or use the signature.");
  }

  if (!claimed.otpHash || !sameHash(claimed.otpHash, hashOtp(job.id, input.code))) {
    const left = Math.max(0, OTP_MAX_ATTEMPTS - claimed.attempts);
    throw new OtpError(
      "wrong_code",
      left > 0 ? `Wrong code. ${left} attempt${left === 1 ? "" : "s"} left.` : "Wrong code. Send a new code or use the signature.",
      { attemptsLeft: left },
    );
  }

  await db().transaction(async (tx) => {
    await tx
      .update(jobProofs)
      .set({ otpVerified: true, otpVerifiedAt: now, otpHash: null, otpExpiresAt: null })
      .where(and(eq(jobProofs.jobId, job.id), eq(jobProofs.otpVerified, false)));
    // The code is spent; never deliver it if it is still queued.
    await cancelPending(tx, job.id, "otp", "verified");
  });
}

/** What the engineer's screen needs to restore OTP state after a page reload. */
export function otpStatusFor(
  proof: Pick<typeof jobProofs.$inferSelect, "otpVerified" | "otpHash" | "otpExpiresAt" | "otpSendCount" | "otpLastSentAt">,
  now: Date,
) {
  const gapLeftMs = proof.otpLastSentAt ? OTP_RESEND_GAP_MS - (now.getTime() - proof.otpLastSentAt.getTime()) : 0;
  return {
    verified: proof.otpVerified,
    codeOutstanding: !!proof.otpHash && !!proof.otpExpiresAt && proof.otpExpiresAt.getTime() > now.getTime(),
    sendsLeft: Math.max(0, OTP_MAX_SENDS - proof.otpSendCount),
    resendInSeconds: Math.max(0, Math.ceil(gapLeftMs / 1000)),
  };
}
