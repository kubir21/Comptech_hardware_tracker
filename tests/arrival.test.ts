import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db/client";
import { jobProofs, jobs, whatsappOutbox } from "@/db/schema";
import { ArrivalError, recordArrival } from "@/lib/arrival";
import { createJob } from "@/lib/jobs";
import { dataRoot } from "@/lib/storage";
import { makeUser, resetDb } from "./helpers/db";

const SITE = { lat: 28.5494, lng: 77.2519 };
const north = (m: number) => ({ lat: SITE.lat + m / 111_195, lng: SITE.lng });

let admin: Awaited<ReturnType<typeof makeUser>>;
let admin2: Awaited<ReturnType<typeof makeUser>>;
let asha: Awaited<ReturnType<typeof makeUser>>;
let ravi: Awaited<ReturnType<typeof makeUser>>;
let jobId: string;
let photo: Buffer;

const photosDir = () => path.join(dataRoot(), "photos");
const photoFiles = async () => readdir(photosDir()).catch(() => [] as string[]);

beforeAll(async () => {
  photo = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#4a6" } }).jpeg().toBuffer();
  // Warm the font pipeline so the first test is not charged for it.
  const { processPhoto } = await import("@/lib/photo");
  await processPhoto(photo, "warm up");
}, 60_000);

afterAll(() => rm(dataRoot(), { recursive: true, force: true }));

beforeEach(async () => {
  await rm(dataRoot(), { recursive: true, force: true });
  await resetDb();
  admin = await makeUser("Admin One", "+919000000001", "admin");
  admin2 = await makeUser("Admin Two", "+919000000004", "admin");
  asha = await makeUser("Asha", "+919000000002", "engineer");
  ravi = await makeUser("Ravi", "+919000000003", "engineer");
  const job = await createJob(admin, {
    type: "delivery",
    clientName: "Sharma Traders",
    clientPhone: "+919810012345",
    address: "12 Nehru Place",
    siteLat: SITE.lat,
    siteLng: SITE.lng,
    hardwareDetails: "Laptop",
    assignedTo: asha.id,
  });
  jobId = job.id;
  await db().delete(whatsappOutbox); // drop the assignment message; arrival alerts are under test
});

const arrive = (over: Partial<Parameters<typeof recordArrival>[0]> = {}) =>
  recordArrival({
    engineer: asha,
    jobId,
    ...SITE,
    accuracyM: 12,
    captureMethod: "camera",
    photo,
    ...over,
  });

describe("recordArrival", () => {
  it("verifies an on-site arrival, stores the proof and alerts every active admin with the photo", async () => {
    const now = new Date("2026-11-30T13:11:07Z");
    const res = await arrive({ now });

    expect(res).toMatchObject({ outcome: "recorded", result: "verified", flagReason: null, arrivedAt: now });
    expect(res.distanceM).toBeLessThan(1);

    const [job] = await db().select().from(jobs).where(eq(jobs.id, jobId));
    expect(job.status).toBe("arrived");
    const [proof] = await db().select().from(jobProofs).where(eq(jobProofs.jobId, jobId));
    expect(proof.arrivedAt?.toISOString()).toBe(now.toISOString());
    expect(proof.arrivalCaptureMethod).toBe("camera");
    expect((await stat(path.join(dataRoot(), proof.arrivalPhotoPath!))).size).toBeGreaterThan(1000);

    const alerts = await db().select().from(whatsappOutbox);
    expect(alerts.map((a) => a.toPhone).sort()).toEqual([admin.phone, admin2.phone].sort());
    for (const a of alerts) {
      expect(a.kind).toBe("arrival_alert");
      expect(a.attachmentPath).toBe(proof.arrivalPhotoPath);
      expect(a.message).toContain("VERIFIED");
      expect(a.message).toContain("Asha");
    }
  });

  it("flags an off-site arrival but still records it", async () => {
    const res = await arrive({ ...north(500) });
    expect(res.result).toBe("flagged");
    expect(res.flagReason).toBe("off_site");
    expect(Math.round(res.distanceM)).toBeGreaterThan(490);
    const [alert] = await db().select().from(whatsappOutbox);
    expect(alert.message).toMatch(/FLAGGED: off-site, 5\d\d m from site/);
  });

  it("flags poor accuracy even on the pin", async () => {
    const res = await arrive({ accuracyM: 2000 });
    expect(res).toMatchObject({ result: "flagged", flagReason: "low_accuracy" });
  });

  it("a repeated tap returns the saved proof and adds nothing", async () => {
    const first = await arrive();
    const filesAfterFirst = await photoFiles();
    const again = await arrive({ now: new Date("2030-01-01T00:00:00Z"), ...north(900) });

    expect(again.outcome).toBe("already_arrived");
    expect(again.arrivedAt).toEqual(first.arrivedAt);
    expect(again.result).toBe("verified");
    expect(await db().select().from(jobProofs)).toHaveLength(1);
    expect(await db().select().from(whatsappOutbox)).toHaveLength(2);
    expect(await photoFiles()).toEqual(filesAfterFirst);
  });

  it("two simultaneous taps record exactly one arrival and leave one file", async () => {
    const results = await Promise.all([arrive(), arrive()]);
    expect(results.map((r) => r.outcome).sort()).toEqual(["already_arrived", "recorded"]);
    expect(await db().select().from(jobProofs)).toHaveLength(1);
    expect(await db().select().from(whatsappOutbox)).toHaveLength(2);
    expect(await photoFiles()).toHaveLength(1);
  });

  it("another engineer and admins cannot check in, and see a plain not-found", async () => {
    for (const who of [ravi, admin]) {
      await expect(arrive({ engineer: who })).rejects.toMatchObject({ code: "not_found" });
    }
    const [job] = await db().select().from(jobs).where(eq(jobs.id, jobId));
    expect(job.status).toBe("assigned");
    expect(await db().select().from(jobProofs)).toHaveLength(0);
  });

  it("rejects an unreadable photo and leaves no state or file", async () => {
    await expect(arrive({ photo: Buffer.from("definitely not a jpeg") })).rejects.toMatchObject({
      code: "invalid_photo",
    });
    const [job] = await db().select().from(jobs).where(eq(jobs.id, jobId));
    expect(job.status).toBe("assigned");
    expect(await photoFiles()).toHaveLength(0);
  });

  it("removes the saved photo when the database write fails", async () => {
    // A stray proof row makes the insert violate the unique job_id constraint while status is still assigned.
    await db().insert(jobProofs).values({ jobId });
    await expect(arrive()).rejects.toBeDefined();
    expect(await photoFiles()).toHaveLength(0);
    const [job] = await db().select().from(jobs).where(eq(jobs.id, jobId));
    expect(job.status).toBe("assigned");
    expect(await db().select().from(whatsappOutbox)).toHaveLength(0);
  });

  it("uses the server clock: the stored time is the one passed in, never client data", async () => {
    const before = Date.now();
    const res = await arrive();
    expect(res.arrivedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(res.arrivedAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("does not alert inactive admins", async () => {
    await makeUser("Retired", "+919000000008", "admin", { active: false });
    await arrive();
    const phones = (await db().select().from(whatsappOutbox)).map((a) => a.toPhone);
    expect(phones).not.toContain("+919000000008");
  });
});

describe("ArrivalError", () => {
  it("carries a machine-readable code", () => {
    expect(new ArrivalError("invalid_photo", "x").code).toBe("invalid_photo");
  });
});
