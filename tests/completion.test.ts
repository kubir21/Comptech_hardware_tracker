import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db/client";
import { jobProofs, jobs, whatsappOutbox } from "@/db/schema";
import { CompletionError, recordCompletion, type CompletionInput } from "@/lib/completion";
import { sendOtp, verifyOtp } from "@/lib/otp";
import { dataRoot } from "@/lib/storage";
import { SITE, latestOtpCode, makeArrivedJob, makeUser, resetDb } from "./helpers/db";

let admin: Awaited<ReturnType<typeof makeUser>>;
let asha: Awaited<ReturnType<typeof makeUser>>;
let ravi: Awaited<ReturnType<typeof makeUser>>;
let jobId: string;
let photo: Buffer;
let signature: Buffer;

const dir = (d: string) => readdir(path.join(dataRoot(), d)).catch(() => [] as string[]);
const proof = async () => (await db().select().from(jobProofs).where(eq(jobProofs.jobId, jobId)))[0];
const status = async () => (await db().select().from(jobs).where(eq(jobs.id, jobId)))[0].status;

beforeAll(async () => {
  photo = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#46a" } }).jpeg().toBuffer();
  const svg =
    '<svg width="600" height="200" xmlns="http://www.w3.org/2000/svg"><path d="M20 150 C 100 20, 160 180, 260 60 S 420 170, 560 40" stroke="black" stroke-width="5" fill="none"/></svg>';
  signature = await sharp({ create: { width: 600, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: Buffer.from(svg) }])
    .png()
    .toBuffer();
  const { processPhoto } = await import("@/lib/photo");
  await processPhoto(photo, "warm up");
}, 60_000);

afterAll(() => rm(dataRoot(), { recursive: true, force: true }));

beforeEach(async () => {
  await rm(dataRoot(), { recursive: true, force: true });
  await resetDb();
  admin = await makeUser("Admin", "+919000000001", "admin");
  asha = await makeUser("Asha", "+919000000002", "engineer");
  ravi = await makeUser("Ravi", "+919000000003", "engineer");
  jobId = (await makeArrivedJob(admin, asha.id)).id;
});

const complete = (over: Partial<CompletionInput> = {}) =>
  recordCompletion({
    engineer: asha,
    jobId,
    ...SITE,
    accuracyM: 15,
    captureMethod: "camera",
    photo,
    receiverName: "Mr Sharma",
    notes: "Handed over with charger",
    verification: { method: "signature", png: signature },
    ...over,
  });

const verifyCustomer = async () => {
  await sendOtp({ engineer: asha, jobId, now: new Date() });
  await verifyOtp({ engineer: asha, jobId, code: await latestOtpCode(jobId) });
};

describe("completion with a signature", () => {
  it("completes, stores the proof and files, and locks the job", async () => {
    const now = new Date("2026-12-01T11:30:00Z");
    const res = await complete({ now });
    expect(res).toMatchObject({ outcome: "completed", verificationMethod: "signature", receiverName: "Mr Sharma", completedAt: now });

    expect(await status()).toBe("completed");
    const p = await proof();
    expect(p.completedAt?.toISOString()).toBe(now.toISOString());
    expect(p).toMatchObject({ verificationMethod: "signature", notes: "Handed over with charger", completionCaptureMethod: "camera" });
    expect((await stat(path.join(dataRoot(), p.completionPhotoPath!))).size).toBeGreaterThan(1000);
    expect((await sharp(path.join(dataRoot(), p.signaturePath!)).metadata()).format).toBe("png");
    expect(await dir("photos")).toHaveLength(1);
    expect(await dir("signatures")).toHaveLength(1);
  });

  it("rejects a blank signature and leaves nothing behind", async () => {
    const empty = await sharp({ create: { width: 600, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    await expect(complete({ verification: { method: "signature", png: empty } })).rejects.toMatchObject({ code: "invalid_signature" });
    expect(await status()).toBe("arrived");
    expect(await dir("photos")).toHaveLength(0);
    expect(await dir("signatures")).toHaveLength(0);
  });
});

describe("completion with an OTP", () => {
  it("requires the customer to be verified first", async () => {
    await expect(complete({ verification: { method: "otp" } })).rejects.toMatchObject({ code: "otp_required" });
    await sendOtp({ engineer: asha, jobId, now: new Date() }); // sent but not verified is not enough
    await expect(complete({ verification: { method: "otp" } })).rejects.toMatchObject({ code: "otp_required" });
    expect(await status()).toBe("arrived");
    expect(await dir("photos")).toHaveLength(0);
  });

  it("completes after a correct code, records OTP as the method and stores no signature", async () => {
    await verifyCustomer();
    const res = await complete({ verification: { method: "otp" } });
    expect(res.verificationMethod).toBe("otp");
    const p = await proof();
    expect(p).toMatchObject({ verificationMethod: "otp", signaturePath: null, otpVerified: true });
    expect(await dir("signatures")).toHaveLength(0);
  });
});

describe("state and access rules", () => {
  it("refuses a job that has not arrived", async () => {
    await db().update(jobs).set({ status: "assigned" }).where(eq(jobs.id, jobId));
    await expect(complete()).rejects.toMatchObject({ code: "not_arrived" });
  });

  it("other engineers and admins get a plain not-found", async () => {
    for (const who of [ravi, admin]) await expect(complete({ engineer: who })).rejects.toMatchObject({ code: "not_found" });
    expect(await status()).toBe("arrived");
  });

  it("a repeat submit returns the saved completion and changes nothing", async () => {
    const first = await complete({ now: new Date("2026-12-01T11:30:00Z") });
    const filesAfter = [await dir("photos"), await dir("signatures")];
    const again = await complete({ receiverName: "Someone Else", notes: "tampered", now: new Date("2027-01-01T00:00:00Z") });

    expect(again).toMatchObject({ outcome: "already_completed", receiverName: "Mr Sharma", completedAt: first.completedAt });
    const p = await proof();
    expect(p.receiverName).toBe("Mr Sharma");
    expect(p.notes).toBe("Handed over with charger");
    expect([await dir("photos"), await dir("signatures")]).toEqual(filesAfter);
  });

  it("two simultaneous submits complete once and keep one set of files", async () => {
    const results = await Promise.all([complete(), complete()]);
    expect(results.map((r) => r.outcome).sort()).toEqual(["already_completed", "completed"]);
    expect(await dir("photos")).toHaveLength(1);
    expect(await dir("signatures")).toHaveLength(1);
  });

  it("withdraws a still-queued OTP when the job is completed another way", async () => {
    await sendOtp({ engineer: asha, jobId, now: new Date() });
    await complete();
    const [row] = await db().select().from(whatsappOutbox);
    expect(row).toMatchObject({ status: "cancelled", message: "", lastError: "job completed" });
  });

  it("rejects an unreadable photo without saving a signature", async () => {
    await expect(complete({ photo: Buffer.from("not a photo") })).rejects.toMatchObject({ code: "invalid_photo" });
    expect(await dir("signatures")).toHaveLength(0);
    expect(await status()).toBe("arrived");
  });
});

describe("input cleaning", () => {
  it("strips control characters, keeps newlines in notes and trims", async () => {
    await complete({ receiverName: "  Ravi\u0000 Kumar\n\t ", notes: "line one\nline two\u0007 " });
    const p = await proof();
    expect(p.receiverName).toBe("Ravi Kumar");
    expect(p.notes).toBe("line one\nline two");
  });

  it("requires a receiver name and bounds lengths", async () => {
    await expect(complete({ receiverName: "   " })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(complete({ receiverName: "x".repeat(121) })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(complete({ notes: "n".repeat(1001) })).rejects.toMatchObject({ code: "invalid_input" });
    expect(await status()).toBe("arrived");
  });

  it("treats empty notes as none", async () => {
    await complete({ notes: "" });
    expect((await proof()).notes).toBeNull();
  });
});

describe("CompletionError", () => {
  it("carries a machine-readable code", () => {
    expect(new CompletionError("otp_required", "x").code).toBe("otp_required");
  });
});
