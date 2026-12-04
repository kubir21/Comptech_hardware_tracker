import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db/client";
import { jobProofs, jobs, whatsappOutbox } from "@/db/schema";
import { buildReceiptPdf } from "@/lib/receipt";
import { generateReceipt, jobsNeedingReceipt } from "@/lib/receipts";
import { dataRoot, readStored, saveBuffer } from "@/lib/storage";
import { makeArrivedJob, makeUser, resetDb } from "./helpers/db";

let jobId: string;

const receipts = () => readdir(path.join(dataRoot(), "receipts")).catch(() => [] as string[]);
const outbox = () => db().select().from(whatsappOutbox).where(eq(whatsappOutbox.jobId, jobId));

async function complete(method: "otp" | "signature") {
  const photo = await sharp({ create: { width: 640, height: 480, channels: 3, background: "#3a7" } }).jpeg().toBuffer();
  const sig = await sharp({ create: { width: 400, height: 150, channels: 3, background: "#fff" } }).png().toBuffer();
  const arrivalPhotoPath = await saveBuffer("photos", photo, "jpg");
  const completionPhotoPath = await saveBuffer("photos", photo, "jpg");
  const signaturePath = method === "signature" ? await saveBuffer("signatures", sig, "png") : null;
  const now = new Date();
  await db()
    .update(jobProofs)
    .set({
      arrivalPhotoPath,
      completedAt: now,
      completionLat: 28.5494,
      completionLng: 77.2519,
      completionAccuracyM: 12,
      completionPhotoPath,
      completionCaptureMethod: "camera",
      receiverName: "Mr Sharma",
      notes: 'Handed over "as is"\nwith charger',
      verificationMethod: method,
      signaturePath,
      otpVerified: method === "otp",
      otpVerifiedAt: method === "otp" ? now : null,
    })
    .where(eq(jobProofs.jobId, jobId));
  await db().update(jobs).set({ status: "completed" }).where(eq(jobs.id, jobId));
}

afterAll(() => rm(dataRoot(), { recursive: true, force: true }));

beforeEach(async () => {
  await rm(dataRoot(), { recursive: true, force: true });
  await resetDb();
  const admin = await makeUser("Admin", "+919000000010", "admin");
  await makeUser("Second Admin", "+919000000009", "admin");
  await makeUser("Off Admin", "+919000000008", "admin", { active: false });
  const eng = await makeUser("Asha", "+919000000002", "engineer");
  jobId = (await makeArrivedJob(admin, eng.id)).id;
});

describe("receipt PDF", () => {
  it("renders a one-page PDF for both confirmation methods", async () => {
    for (const method of ["otp", "signature"] as const) {
      await complete(method);
      const [row] = await db().select().from(jobs).innerJoin(jobProofs, eq(jobProofs.jobId, jobs.id)).where(eq(jobs.id, jobId));
      const pdf = await buildReceiptPdf({
        job: row.jobs,
        proof: row.job_proofs,
        engineerName: "Asha",
        arrivalPhoto: await readStored(row.job_proofs.arrivalPhotoPath!),
        completionPhoto: await readStored(row.job_proofs.completionPhotoPath!),
        signature: row.job_proofs.signaturePath ? await readStored(row.job_proofs.signaturePath) : null,
        generatedAt: new Date(),
      });
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      expect(pdf.subarray(-6).toString()).toContain("%%EOF");
      expect(pdf.toString("latin1").match(/\/Type \/Page\b(?!s)/g)).toHaveLength(1);
      // Two photos, the logo and (for signatures) the signature are embedded images.
      const images = pdf.toString("latin1").match(/\/Subtype \/Image/g)?.length ?? 0;
      expect(images).toBeGreaterThanOrEqual(method === "signature" ? 4 : 3);
    }
  }, 30_000);
});

describe("generateReceipt", () => {
  it("is only for completed jobs", async () => {
    await expect(generateReceipt(jobId)).rejects.toThrow(/not completed/);
    expect(await jobsNeedingReceipt()).toEqual([]);
  });

  it("stores one PDF and queues it to every active admin and the customer", async () => {
    await complete("otp");
    expect(await jobsNeedingReceipt()).toEqual([jobId]);

    expect(await generateReceipt(jobId)).toBe("generated");
    const [proof] = await db().select().from(jobProofs).where(eq(jobProofs.jobId, jobId));
    expect(proof.pdfPath).toMatch(/^receipts\/.+\.pdf$/);
    expect(proof.pdfGeneratedAt).toBeInstanceOf(Date);

    const rows = await outbox();
    expect(rows.map((r) => r.kind).sort()).toEqual(["receipt_admin", "receipt_admin", "receipt_customer"]);
    expect(rows.every((r) => r.attachmentPath === proof.pdfPath)).toBe(true);
    expect(rows.map((r) => r.toPhone).sort()).toEqual(["+919000000009", "+919000000010", "+919810012345"]);
    expect(rows.find((r) => r.kind === "receipt_admin")!.message).toContain("Confirmed by: WhatsApp code");
    expect(await jobsNeedingReceipt()).toEqual([]);
  });

  it("never builds a second receipt or queues messages twice", async () => {
    await complete("signature");
    const results = await Promise.all([generateReceipt(jobId), generateReceipt(jobId), generateReceipt(jobId)]);
    expect(results.filter((r) => r === "generated")).toHaveLength(1);
    expect(await receipts()).toHaveLength(1);
    expect(await outbox()).toHaveLength(3);

    expect(await generateReceipt(jobId)).toBe("exists");
    expect(await outbox()).toHaveLength(3);
  }, 30_000);
});
