import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db/client";
import { whatsappOutbox } from "@/db/schema";
import { enqueue } from "@/lib/outbox";
import { OutboxAdminError, dismissMessage, getWhatsappHealth, resendMessage } from "@/lib/outbox-admin";
import { heartbeat } from "@/lib/outbox-worker";
import { makeUser, resetDb } from "./helpers/db";

let admin: Awaited<ReturnType<typeof makeUser>>;
let engineer: Awaited<ReturnType<typeof makeUser>>;

async function problem(kind: string, status: "failed" | "uncertain", encrypt = false) {
  const key = `${kind}:${status}:${Math.random()}`;
  await enqueue(db(), { jobId: null, kind, toPhone: "+919000000001", message: "hello", dedupeKey: key, encrypt });
  const [r] = await db()
    .update(whatsappOutbox)
    .set({ status, lastError: "boom" })
    .where(eq(whatsappOutbox.dedupeKey, key))
    .returning();
  return r;
}
const byId = async (id: number) => (await db().select().from(whatsappOutbox).where(eq(whatsappOutbox.id, id)))[0];

beforeEach(async () => {
  await resetDb();
  admin = await makeUser("Admin", "+919000000010", "admin");
  engineer = await makeUser("Asha", "+919000000002", "engineer");
});

describe("health", () => {
  it("reports a missing or silent worker and counts problems", async () => {
    expect(await getWhatsappHealth()).toMatchObject({ workerStale: true, workerSeenAt: null, problemCount: 0 });
    await heartbeat(new Date(), false, {});
    await problem("arrival_alert", "failed");
    await problem("receipt_customer", "uncertain");
    expect(await getWhatsappHealth()).toMatchObject({ workerStale: false, whatsappLinked: false, problemCount: 2 });
    expect((await getWhatsappHealth(new Date(Date.now() + 120_000))).workerStale).toBe(true);
  });
});

describe("resend and dismiss", () => {
  it("queues a fresh copy and closes the original", async () => {
    const original = await problem("receipt_customer", "uncertain");
    const copyId = await resendMessage(admin, original.id);
    const copy = await byId(copyId);
    expect(copy).toMatchObject({ status: "pending", message: "hello", kind: "receipt_customer", attempts: 0 });
    expect(copy.dedupeKey).not.toBe(original.dedupeKey);
    expect((await byId(original.id)).status).toBe("cancelled");
    await expect(resendMessage(admin, original.id)).rejects.toMatchObject({ code: "gone" });
  });

  it("never resends a one-time code", async () => {
    const otp = await problem("otp", "uncertain", true);
    await expect(resendMessage(admin, otp.id)).rejects.toMatchObject({ code: "otp" });
    expect((await byId(otp.id)).status).toBe("uncertain");
  });

  it("dismisses and wipes text", async () => {
    const r = await problem("otp", "failed", true);
    await dismissMessage(admin, r.id);
    expect(await byId(r.id)).toMatchObject({ status: "cancelled", message: "" });
    await expect(dismissMessage(admin, r.id)).rejects.toBeInstanceOf(OutboxAdminError);
  });

  it("refuses engineers", async () => {
    const r = await problem("arrival_alert", "failed");
    await expect(resendMessage(engineer, r.id)).rejects.toMatchObject({ code: "forbidden" });
    await expect(dismissMessage(engineer, r.id)).rejects.toMatchObject({ code: "forbidden" });
  });
});
