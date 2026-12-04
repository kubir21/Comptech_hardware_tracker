import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { jobProofs, jobs } from "@/db/schema";
import { getJobFor } from "@/lib/jobs";
import { cancelPending } from "@/lib/outbox";
import { PhotoError, processPhoto, watermarkText } from "@/lib/photo";
import { SignatureError, processSignature } from "@/lib/signature";
import { removeStored, saveBuffer } from "@/lib/storage";
import type { SessionUser } from "@/lib/auth/session";

/**
 * Closes a job.
 *
 * Rules enforced here (the UI is only a convenience):
 *  - the job must already be `arrived`; no skipping steps;
 *  - the customer must be verified, either by a correct OTP already recorded on
 *    the proof or by a signature uploaded with this request;
 *  - the completion time is the server clock, shared with the photo watermark;
 *  - one transaction under a row lock flips the job to `completed`, so a double
 *    submit yields one completion and the loser gets the saved result;
 *  - once completed the engineer has no code path that changes the job.
 */
export type CompletionInput = {
  engineer: SessionUser;
  jobId: string;
  lat: number;
  lng: number;
  accuracyM: number;
  captureMethod: "camera" | "file_input";
  photo: Buffer;
  receiverName: string;
  notes?: string;
  verification: { method: "otp" } | { method: "signature"; png: Buffer };
  now?: Date;
};

export type CompletionSummary = {
  outcome: "completed" | "already_completed";
  completedAt: Date;
  verificationMethod: "otp" | "signature";
  receiverName: string;
};

export type CompletionErrorCode =
  | "not_found"
  | "not_arrived"
  | "otp_required"
  | "invalid_photo"
  | "invalid_signature"
  | "invalid_input";

export class CompletionError extends Error {
  constructor(
    readonly code: CompletionErrorCode,
    message: string,
  ) {
    super(message);
  }
}

// Strip control characters (they break PDF and WhatsApp text); keep newlines in notes.
const clean = (s: string, keepNewlines: boolean) =>
  s
    .replace(keepNewlines ? /[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F]/g : /[\u0000-\u001F\u007F]/g, "")
    .trim();

async function savedSummary(jobId: string): Promise<CompletionSummary | null> {
  const [p] = await db().select().from(jobProofs).where(eq(jobProofs.jobId, jobId)).limit(1);
  if (!p?.completedAt || !p.verificationMethod || !p.receiverName) return null;
  return {
    outcome: "already_completed",
    completedAt: p.completedAt,
    verificationMethod: p.verificationMethod,
    receiverName: p.receiverName,
  };
}

export async function recordCompletion(input: CompletionInput): Promise<CompletionSummary> {
  const now = input.now ?? new Date();
  if (input.engineer.role !== "engineer") throw new CompletionError("not_found", "Job not found");

  const found = await getJobFor(input.engineer, input.jobId);
  if (!found) throw new CompletionError("not_found", "Job not found");
  const job = found.job;

  if (job.status === "completed") {
    const done = await savedSummary(job.id);
    if (done) return done;
    throw new CompletionError("not_found", "Job not found");
  }
  if (job.status !== "arrived") throw new CompletionError("not_arrived", "Check in on arrival before completing the job.");

  const receiverName = clean(input.receiverName, false);
  const notes = clean(input.notes ?? "", true);
  if (receiverName.length < 1 || receiverName.length > 120) {
    throw new CompletionError("invalid_input", "Enter the name of the person who received it.");
  }
  if (notes.length > 1000) throw new CompletionError("invalid_input", "Notes are too long (1000 characters maximum).");

  const [proof] = await db().select().from(jobProofs).where(eq(jobProofs.jobId, job.id)).limit(1);
  if (!proof) throw new CompletionError("not_arrived", "Check in on arrival before completing the job.");
  if (input.verification.method === "otp" && !proof.otpVerified) {
    throw new CompletionError("otp_required", "Verify the customer's code first, or use the signature.");
  }

  let jpeg: Buffer;
  let signaturePng: Buffer | null = null;
  try {
    if (input.verification.method === "signature") signaturePng = await processSignature(input.verification.png);
  } catch (err) {
    if (err instanceof SignatureError) throw new CompletionError("invalid_signature", err.message);
    throw err;
  }
  try {
    jpeg = await processPhoto(
      input.photo,
      watermarkText({ engineer: input.engineer.name, when: now, lat: input.lat, lng: input.lng }),
    );
  } catch (err) {
    if (err instanceof PhotoError) throw new CompletionError("invalid_photo", err.message);
    throw err;
  }

  const saved: string[] = [];
  try {
    const photoPath = await saveBuffer("photos", jpeg, "jpg");
    saved.push(photoPath);
    const signaturePath = signaturePng ? await saveBuffer("signatures", signaturePng, "png") : null;
    if (signaturePath) saved.push(signaturePath);

    return await db().transaction(async (tx) => {
      const discard = () => Promise.all(saved.map((p) => removeStored(p)));

      const [locked] = await tx.select().from(jobs).where(eq(jobs.id, job.id)).for("update");
      if (locked.status === "completed") {
        await discard();
        const done = await savedSummary(job.id);
        if (done) return done;
        throw new CompletionError("not_found", "Job not found");
      }
      if (locked.status !== "arrived") {
        await discard();
        throw new CompletionError("not_arrived", "Check in on arrival before completing the job.");
      }
      const [p] = await tx.select().from(jobProofs).where(eq(jobProofs.jobId, job.id)).for("update");
      if (input.verification.method === "otp" && !p?.otpVerified) {
        await discard();
        throw new CompletionError("otp_required", "Verify the customer's code first, or use the signature.");
      }

      await tx
        .update(jobProofs)
        .set({
          completedAt: now,
          completionLat: input.lat,
          completionLng: input.lng,
          completionAccuracyM: input.accuracyM,
          completionPhotoPath: photoPath,
          completionCaptureMethod: input.captureMethod,
          receiverName,
          notes: notes || null,
          verificationMethod: input.verification.method,
          signaturePath,
        })
        .where(eq(jobProofs.jobId, job.id));
      await tx.update(jobs).set({ status: "completed", updatedAt: now }).where(eq(jobs.id, job.id));
      // A code still waiting to be sent would reach the customer after the job is closed.
      await cancelPending(tx, job.id, "otp", "job completed");

      return {
        outcome: "completed" as const,
        completedAt: now,
        verificationMethod: input.verification.method,
        receiverName,
      };
    });
  } catch (err) {
    await Promise.all(saved.map((p) => removeStored(p))).catch(() => {});
    throw err;
  }
}
