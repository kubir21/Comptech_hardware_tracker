import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db/client";
import { jobProofs, jobs, whatsappOutbox } from "@/db/schema";
import {
  OTP_MAX_ATTEMPTS,
  OTP_MAX_SENDS,
  OTP_RESEND_GAP_MS,
  OTP_TTL_MS,
  OtpError,
  hashOtp,
  sendOtp,
  verifyOtp,
} from "@/lib/otp";
import { decryptMessage } from "@/lib/outbox-crypto";
import { latestOtpCode, makeArrivedJob, makeUser, resetDb } from "./helpers/db";

let admin: Awaited<ReturnType<typeof makeUser>>;
let asha: Awaited<ReturnType<typeof makeUser>>;
let ravi: Awaited<ReturnType<typeof makeUser>>;
let jobId: string;

const T0 = new Date("2026-12-01T10:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const proof = async () => (await db().select().from(jobProofs).where(eq(jobProofs.jobId, jobId)))[0];
const wrongCode = (c: string) => (Number(c) + 1).toString().padStart(4, "0").slice(-4);

beforeEach(async () => {
  await resetDb();
  admin = await makeUser("Admin", "+919000000001", "admin");
  asha = await makeUser("Asha", "+919000000002", "engineer");
  ravi = await makeUser("Ravi", "+919000000003", "engineer");
  jobId = (await makeArrivedJob(admin, asha.id, "+919810012345")).id;
});

describe("sendOtp", () => {
  it("queues one encrypted, high-priority message to the admin-entered client number", async () => {
    const res = await sendOtp({ engineer: asha, jobId, now: T0 });
    expect(res.sendsLeft).toBe(OTP_MAX_SENDS - 1);

    const rows = await db().select().from(whatsappOutbox);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row).toMatchObject({
      kind: "otp",
      toPhone: "+919810012345",
      priority: 100,
      messageEncrypted: true,
      status: "pending",
    });
    expect(row.expiresAt?.getTime()).toBe(T0.getTime() + OTP_TTL_MS);

    const code = await latestOtpCode(jobId);
    expect(code).toMatch(/^\d{4}$/);
    // The code must not be readable from the stored row.
    expect(row.message).not.toContain(code);
    expect(decryptMessage(row.message)).toContain("CMP-");
  });

  it("stores only a keyed hash of the code", async () => {
    await sendOtp({ engineer: asha, jobId, now: T0 });
    const code = await latestOtpCode(jobId);
    const p = await proof();
    expect(p.otpHash).toBe(hashOtp(jobId, code));
    expect(p.otpHash).not.toContain(code);
    expect(p.otpHash).not.toBe(hashOtp("another-job", code));
    expect(p.otpAttempts).toBe(0);
    expect(p.otpSendCount).toBe(1);
  });

  it("enforces the resend gap, then allows a resend and withdraws the unsent first code", async () => {
    await sendOtp({ engineer: asha, jobId, now: T0 });
    await expect(sendOtp({ engineer: asha, jobId, now: at(30_000) })).rejects.toMatchObject({
      code: "too_soon",
      detail: { retryAfterSeconds: 30 },
    });
    await sendOtp({ engineer: asha, jobId, now: at(OTP_RESEND_GAP_MS) });

    const rows = await db().select().from(whatsappOutbox).orderBy(whatsappOutbox.id);
    expect(rows.map((r) => r.status)).toEqual(["cancelled", "pending"]);
    expect(rows[0].message).toBe("");
    expect(rows[0].lastError).toBe("superseded");
  });

  it("caps sends per job", async () => {
    for (let i = 0; i < OTP_MAX_SENDS; i++) {
      await sendOtp({ engineer: asha, jobId, now: at(i * OTP_RESEND_GAP_MS) });
    }
    await expect(sendOtp({ engineer: asha, jobId, now: at(10 * OTP_RESEND_GAP_MS) })).rejects.toMatchObject({
      code: "send_limit",
    });
  });

  it("a new code resets the attempt counter", async () => {
    await sendOtp({ engineer: asha, jobId, now: T0 });
    const code = await latestOtpCode(jobId);
    await expect(verifyOtp({ engineer: asha, jobId, code: wrongCode(code), now: at(1000) })).rejects.toBeInstanceOf(OtpError);
    expect((await proof()).otpAttempts).toBe(1);
    await sendOtp({ engineer: asha, jobId, now: at(OTP_RESEND_GAP_MS) });
    expect((await proof()).otpAttempts).toBe(0);
  });

  it("is refused for other engineers, admins, unarrived and completed jobs", async () => {
    await expect(sendOtp({ engineer: ravi, jobId })).rejects.toMatchObject({ code: "not_found" });
    await expect(sendOtp({ engineer: admin, jobId })).rejects.toMatchObject({ code: "not_found" });

    await db().update(jobs).set({ status: "assigned" }).where(eq(jobs.id, jobId));
    await expect(sendOtp({ engineer: asha, jobId })).rejects.toMatchObject({ code: "wrong_state" });
    await db().update(jobs).set({ status: "completed" }).where(eq(jobs.id, jobId));
    await expect(sendOtp({ engineer: asha, jobId })).rejects.toMatchObject({ code: "wrong_state" });
    expect(await db().select().from(whatsappOutbox)).toHaveLength(0);
  });

  it("two simultaneous sends create one code (the gap applies under concurrency)", async () => {
    const results = await Promise.allSettled([
      sendOtp({ engineer: asha, jobId, now: T0 }),
      sendOtp({ engineer: asha, jobId, now: T0 }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await db().select().from(whatsappOutbox)).filter((r) => r.status === "pending")).toHaveLength(1);
    expect((await proof()).otpSendCount).toBe(1);
  });
});

describe("verifyOtp", () => {
  it("accepts the right code once, consumes it and withdraws the queued message", async () => {
    await sendOtp({ engineer: asha, jobId, now: T0 });
    const code = await latestOtpCode(jobId);
    await verifyOtp({ engineer: asha, jobId, code, now: at(5000) });

    const p = await proof();
    expect(p.otpVerified).toBe(true);
    expect(p.otpVerifiedAt?.getTime()).toBe(at(5000).getTime());
    expect(p.otpHash).toBeNull();
    const [row] = await db().select().from(whatsappOutbox);
    expect(row.status).toBe("cancelled");
    expect(row.message).toBe("");

    await expect(verifyOtp({ engineer: asha, jobId, code, now: at(6000) })).rejects.toMatchObject({ code: "already_verified" });
    await expect(sendOtp({ engineer: asha, jobId, now: at(120_000) })).rejects.toMatchObject({ code: "already_verified" });
  });

  it("wrong codes spend attempts and report what is left", async () => {
    await sendOtp({ engineer: asha, jobId, now: T0 });
    const code = await latestOtpCode(jobId);
    const bad = wrongCode(code);
    await expect(verifyOtp({ engineer: asha, jobId, code: bad, now: at(1000) })).rejects.toMatchObject({
      code: "wrong_code",
      detail: { attemptsLeft: OTP_MAX_ATTEMPTS - 1 },
    });
    expect((await proof()).otpVerified).toBe(false);
  });

  it("locks after 5 wrong attempts even for the correct code", async () => {
    await sendOtp({ engineer: asha, jobId, now: T0 });
    const code = await latestOtpCode(jobId);
    for (let i = 0; i < OTP_MAX_ATTEMPTS; i++) {
      await expect(verifyOtp({ engineer: asha, jobId, code: wrongCode(code), now: at(1000) })).rejects.toMatchObject({ code: "wrong_code" });
    }
    await expect(verifyOtp({ engineer: asha, jobId, code, now: at(2000) })).rejects.toMatchObject({ code: "locked" });
    expect((await proof()).otpVerified).toBe(false);
    // A fresh code unlocks.
    await sendOtp({ engineer: asha, jobId, now: at(OTP_RESEND_GAP_MS) });
    await verifyOtp({ engineer: asha, jobId, code: await latestOtpCode(jobId), now: at(OTP_RESEND_GAP_MS + 1000) });
    expect((await proof()).otpVerified).toBe(true);
  });

  it("parallel guesses can never spend more than the attempt cap", async () => {
    await sendOtp({ engineer: asha, jobId, now: T0 });
    const code = await latestOtpCode(jobId);
    const bad = wrongCode(code);
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => verifyOtp({ engineer: asha, jobId, code: bad, now: at(1000) })),
    );
    const wrong = results.filter((r) => r.status === "rejected" && (r.reason as OtpError).code === "wrong_code");
    const locked = results.filter((r) => r.status === "rejected" && (r.reason as OtpError).code === "locked");
    expect(wrong).toHaveLength(OTP_MAX_ATTEMPTS);
    expect(locked).toHaveLength(20 - OTP_MAX_ATTEMPTS);
    expect((await proof()).otpAttempts).toBe(OTP_MAX_ATTEMPTS);
  });

  it("rejects an expired code, including at the exact expiry instant", async () => {
    await sendOtp({ engineer: asha, jobId, now: T0 });
    const code = await latestOtpCode(jobId);
    await expect(verifyOtp({ engineer: asha, jobId, code, now: at(OTP_TTL_MS) })).rejects.toMatchObject({ code: "expired" });
    await expect(verifyOtp({ engineer: asha, jobId, code, now: at(OTP_TTL_MS + 1) })).rejects.toMatchObject({ code: "expired" });
    // One millisecond earlier it still works.
    await verifyOtp({ engineer: asha, jobId, code, now: at(OTP_TTL_MS - 1) });
  });

  it("needs a code to have been sent, and a 4-digit input", async () => {
    await expect(verifyOtp({ engineer: asha, jobId, code: "1234" })).rejects.toMatchObject({ code: "no_code" });
    await sendOtp({ engineer: asha, jobId, now: T0 });
    for (const bad of ["", "12", "12345", "abcd", " 123", "١٢٣٤"]) {
      await expect(verifyOtp({ engineer: asha, jobId, code: bad, now: at(1000) })).rejects.toMatchObject({ code: "wrong_code" });
    }
    // Malformed input must not burn attempts.
    expect((await proof()).otpAttempts).toBe(0);
  });

  it("is refused for other engineers and for completed jobs", async () => {
    await sendOtp({ engineer: asha, jobId, now: T0 });
    const code = await latestOtpCode(jobId);
    await expect(verifyOtp({ engineer: ravi, jobId, code, now: at(1000) })).rejects.toMatchObject({ code: "not_found" });
    await db().update(jobs).set({ status: "completed" }).where(eq(jobs.id, jobId));
    await expect(verifyOtp({ engineer: asha, jobId, code, now: at(1000) })).rejects.toMatchObject({ code: "wrong_state" });
  });
});
