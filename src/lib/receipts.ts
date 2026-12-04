import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import { jobProofs, jobs, users } from "@/db/schema";
import { COMPANY } from "@/lib/company";
import { formatIst } from "@/lib/format";
import { enqueue } from "@/lib/outbox";
import { buildReceiptPdf } from "@/lib/receipt";
import { readStored, removeStored, saveBuffer } from "@/lib/storage";

/**
 * Receipt generation runs in the worker, not in the completion request: a PDF
 * failure must never undo or delay a completed job, and the engineer should not
 * wait on PDF rendering at the customer's door.
 *
 * The file is written first, then one transaction (holding the proof row lock)
 * records the path and queues the WhatsApp messages. If another run got there
 * first, our file is deleted, so a job ends with exactly one receipt and one set
 * of messages.
 */
export type ReceiptRunResult = { generated: string[]; failed: { jobId: string; error: string }[] };

const readOptional = async (rel: string | null) => (rel ? readStored(rel) : null);

export async function generateReceipt(jobId: string, now = new Date()): Promise<"generated" | "exists"> {
  const [row] = await db()
    .select({ job: jobs, proof: jobProofs, engineerName: users.name })
    .from(jobs)
    .innerJoin(jobProofs, eq(jobProofs.jobId, jobs.id))
    .innerJoin(users, eq(users.id, jobs.assignedTo))
    .where(eq(jobs.id, jobId));
  if (!row || row.job.status !== "completed") throw new Error("Job is not completed");
  if (row.proof.pdfPath) return "exists";

  const pdf = await buildReceiptPdf({
    job: row.job,
    proof: row.proof,
    engineerName: row.engineerName,
    arrivalPhoto: await readOptional(row.proof.arrivalPhotoPath),
    completionPhoto: await readOptional(row.proof.completionPhotoPath),
    signature: await readOptional(row.proof.signaturePath),
    generatedAt: now,
  });
  const pdfPath = await saveBuffer("receipts", pdf, "pdf");

  try {
    return await db().transaction(async (tx) => {
      const [locked] = await tx.select().from(jobProofs).where(eq(jobProofs.jobId, jobId)).for("update");
      if (locked.pdfPath) {
        await removeStored(pdfPath);
        return "exists" as const;
      }
      await tx.update(jobProofs).set({ pdfPath, pdfGeneratedAt: now }).where(eq(jobProofs.jobId, jobId));

      const { job, proof } = row;
      const confirmedBy = proof.verificationMethod === "otp" ? "WhatsApp code" : "customer signature";
      const admins = await tx
        .select({ id: users.id, phone: users.phone })
        .from(users)
        .where(and(eq(users.role, "admin"), eq(users.active, true)));
      for (const admin of admins) {
        await enqueue(tx, {
          jobId,
          kind: "receipt_admin",
          toPhone: admin.phone,
          attachmentPath: pdfPath,
          dedupeKey: `receipt:${jobId}:admin:${admin.id}`,
          message: [
            `Completed: ${job.jobCode} (${job.clientName})`,
            `Engineer: ${row.engineerName}`,
            `Time: ${formatIst(proof.completedAt)}`,
            `Received by: ${proof.receiverName ?? "-"}`,
            `Confirmed by: ${confirmedBy}`,
          ].join("\n"),
        });
      }
      await enqueue(tx, {
        jobId,
        kind: "receipt_customer",
        toPhone: job.clientPhone,
        attachmentPath: pdfPath,
        dedupeKey: `receipt:${jobId}:customer`,
        message: [
          `Hello ${job.clientName},`,
          `We finished the ${job.type} on ${formatIst(proof.completedAt)}. Your receipt for job ${job.jobCode} is attached.`,
          `Thanks, ${COMPANY.name}`,
        ].join("\n"),
      });
      return "generated" as const;
    });
  } catch (err) {
    await removeStored(pdfPath).catch(() => {});
    throw err;
  }
}

/** Completed jobs that still have no receipt, oldest first. */
export async function jobsNeedingReceipt(limit = 5): Promise<string[]> {
  const rows = await db()
    .select({ id: jobs.id })
    .from(jobs)
    .innerJoin(jobProofs, eq(jobProofs.jobId, jobs.id))
    .where(and(eq(jobs.status, "completed"), isNull(jobProofs.pdfPath)))
    .orderBy(asc(jobProofs.completedAt))
    .limit(limit);
  return rows.map((r) => r.id);
}
