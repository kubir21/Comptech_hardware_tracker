import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { jobProofs, jobs, users } from "@/db/schema";
import { classifyArrival, haversineMeters } from "@/lib/geo";
import { getJobFor, mapsUrl } from "@/lib/jobs";
import { enqueue } from "@/lib/outbox";
import { PhotoError, processPhoto, watermarkText } from "@/lib/photo";
import { removeStored, saveBuffer } from "@/lib/storage";
import { formatIst } from "@/lib/format";
import type { SessionUser } from "@/lib/auth/session";

/**
 * Records an engineer's arrival.
 *
 * Time: `arrivedAt` is taken from the server clock once, up front, and the same
 * value is written to the photo watermark and the database. Nothing the phone
 * sends is used as a time.
 *
 * Concurrency: the photo is processed and written before the transaction, then
 * the job row is locked and re-checked inside it. Two taps race to the lock; the
 * loser deletes its file and returns the winner's saved proof, so a double tap
 * never creates a second proof, a second file or a second alert.
 */
export type ArrivalInput = {
  engineer: SessionUser;
  jobId: string;
  lat: number;
  lng: number;
  accuracyM: number;
  captureMethod: "camera" | "file_input";
  photo: Buffer;
  now?: Date;
};

export type ArrivalSummary = {
  outcome: "recorded" | "already_arrived";
  arrivedAt: Date;
  distanceM: number;
  result: "verified" | "flagged";
  flagReason: string | null;
};

export class ArrivalError extends Error {
  constructor(
    readonly code: "not_found" | "invalid_photo",
    message: string,
  ) {
    super(message);
  }
}

export function describeDistance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}

function statusLine(result: "verified" | "flagged", reasons: string[], distanceM: number, accuracyM: number) {
  if (result === "verified") return `VERIFIED, ${describeDistance(distanceM)} from site`;
  const parts = reasons.map((r) =>
    r === "off_site" ? `off-site, ${describeDistance(distanceM)} from site` : `low GPS accuracy (about ${Math.round(accuracyM)} m)`,
  );
  return `FLAGGED: ${parts.join("; ")}`;
}

async function existingSummary(jobId: string): Promise<ArrivalSummary | null> {
  const [p] = await db().select().from(jobProofs).where(eq(jobProofs.jobId, jobId)).limit(1);
  if (!p || !p.arrivedAt || p.distanceM === null || !p.arrivalResult) return null;
  return {
    outcome: "already_arrived",
    arrivedAt: p.arrivedAt,
    distanceM: p.distanceM,
    result: p.arrivalResult,
    flagReason: p.flagReason,
  };
}

export async function recordArrival(input: ArrivalInput): Promise<ArrivalSummary> {
  const now = input.now ?? new Date();
  if (input.engineer.role !== "engineer") throw new ArrivalError("not_found", "Job not found");

  // Returns null for another engineer's job, so it looks the same as a missing one.
  const found = await getJobFor(input.engineer, input.jobId);
  if (!found) throw new ArrivalError("not_found", "Job not found");
  const job = found.job;

  if (job.status !== "assigned") {
    const done = await existingSummary(job.id);
    if (done) return done;
    throw new ArrivalError("not_found", "Job not found");
  }

  const distanceM = haversineMeters({ lat: input.lat, lng: input.lng }, { lat: job.siteLat, lng: job.siteLng });
  const { result, reasons } = classifyArrival(distanceM, input.accuracyM);

  let jpeg: Buffer;
  try {
    jpeg = await processPhoto(
      input.photo,
      watermarkText({ engineer: input.engineer.name, when: now, lat: input.lat, lng: input.lng }),
    );
  } catch (err) {
    if (err instanceof PhotoError) throw new ArrivalError("invalid_photo", err.message);
    throw err;
  }
  const photoPath = await saveBuffer("photos", jpeg, "jpg");

  try {
    return await db().transaction(async (tx) => {
      const [locked] = await tx.select().from(jobs).where(eq(jobs.id, job.id)).for("update");
      if (locked.status !== "assigned") {
        // Lost the race: another request recorded the arrival first.
        await removeStored(photoPath);
        const done = await existingSummary(job.id);
        if (done) return done;
        throw new ArrivalError("not_found", "Job not found");
      }

      await tx.insert(jobProofs).values({
        jobId: job.id,
        arrivedAt: now,
        arrivalLat: input.lat,
        arrivalLng: input.lng,
        arrivalAccuracyM: input.accuracyM,
        distanceM,
        arrivalResult: result,
        flagReason: reasons.length ? reasons.join(",") : null,
        arrivalPhotoPath: photoPath,
        arrivalCaptureMethod: input.captureMethod,
      });
      await tx.update(jobs).set({ status: "arrived", updatedAt: now }).where(eq(jobs.id, job.id));

      const admins = await tx
        .select({ id: users.id, phone: users.phone })
        .from(users)
        .where(and(eq(users.role, "admin"), eq(users.active, true)));
      for (const admin of admins) {
        await enqueue(tx, {
          jobId: job.id,
          kind: "arrival_alert",
          toPhone: admin.phone,
          attachmentPath: photoPath,
          dedupeKey: `arrival:${job.id}:${admin.id}`,
          message: [
            `Arrived: ${job.jobCode} (${job.clientName})`,
            `Engineer: ${input.engineer.name}`,
            `Time: ${formatIst(now)}`,
            `Status: ${statusLine(result, reasons, distanceM, input.accuracyM)}`,
            `Location: ${mapsUrl(input.lat, input.lng)}`,
          ].join("\n"),
        });
      }

      return {
        outcome: "recorded" as const,
        arrivedAt: now,
        distanceM,
        result,
        flagReason: reasons.length ? reasons.join(",") : null,
      };
    });
  } catch (err) {
    // Any failure leaves no orphan file behind (removal is a no-op if already deleted).
    await removeStored(photoPath).catch(() => {});
    throw err;
  }
}
