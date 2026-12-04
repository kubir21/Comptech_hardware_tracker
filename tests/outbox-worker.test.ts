import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/db/client";
import { whatsappOutbox, workerStatus } from "@/db/schema";
import { enqueue } from "@/lib/outbox";
import {
  MAX_ATTEMPTS,
  backoffMs,
  claimNext,
  deliver,
  expireStale,
  heartbeat,
  recoverInterrupted,
} from "@/lib/outbox-worker";
import { dataRoot, saveBuffer } from "@/lib/storage";
import type { SendResult, WhatsappDriver } from "@/lib/whatsapp/types";
import { wacliDriver } from "@/lib/whatsapp/wacli";
import { resetDb } from "./helpers/db";

const FAKE = fileURLToPath(new URL("./fixtures/fake-wacli.mjs", import.meta.url));
const ARGS_LOG = path.join(tmpdir(), "comptech-fake-wacli-args.jsonl");

type Call = { jid: string; text: string; file?: string; filename?: string };

function fakeDriver(results: SendResult[]): WhatsappDriver & { calls: Call[] } {
  const calls: Call[] = [];
  const next = () => results.shift() ?? { outcome: "sent" as const, providerMessageId: "x" };
  return {
    name: "fake",
    calls,
    async sendText(jid, text) {
      calls.push({ jid, text });
      return next();
    },
    async sendFile(jid, f) {
      calls.push({ jid, text: f.caption, file: f.path, filename: f.filename });
      return next();
    },
    async authStatus() {
      return { authed: true, detail: "fake" };
    },
  };
}

const row = async (id: number) => (await db().select().from(whatsappOutbox).where(eq(whatsappOutbox.id, id)))[0];
let seq = 0;
async function queue(opts: Partial<Parameters<typeof enqueue>[1]> = {}) {
  seq++;
  await enqueue(db(), {
    jobId: null,
    kind: "arrival_alert",
    toPhone: "+919000000001",
    message: `message ${seq}`,
    dedupeKey: `test:${seq}`,
    ...opts,
  });
  const [r] = await db().select().from(whatsappOutbox).where(eq(whatsappOutbox.dedupeKey, opts.dedupeKey ?? `test:${seq}`));
  return r;
}

afterAll(async () => {
  await rm(dataRoot(), { recursive: true, force: true });
  await rm(ARGS_LOG, { force: true });
});

beforeEach(async () => {
  await resetDb();
  delete process.env.FAKE_WACLI_MODE;
});

describe("claiming", () => {
  it("takes OTPs first, then oldest, and skips rows not yet due or expired", async () => {
    // Rows are stamped by the database clock on insert; claim a moment later.
    const now = new Date(Date.now() + 1000);
    const later = await queue({ message: "later" });
    await db().update(whatsappOutbox).set({ nextAttemptAt: new Date(now.getTime() + 60_000) }).where(eq(whatsappOutbox.id, later.id));
    const first = await queue();
    const second = await queue();
    const otp = await queue({ kind: "otp", priority: 100, encrypt: true, expiresAt: new Date(now.getTime() + 600_000) });
    await queue({ kind: "otp", priority: 100, encrypt: true, expiresAt: new Date(now.getTime() - 1) });

    const order = [];
    for (let r = await claimNext(now); r; r = await claimNext(now)) order.push(r.id);
    expect(order).toEqual([otp.id, first.id, second.id]);
    expect((await row(first.id)).status).toBe("sending");
    expect((await row(first.id)).attempts).toBe(1);
  });

  it("never hands the same row to two claimers", async () => {
    for (let i = 0; i < 5; i++) await queue();
    const claimed = await Promise.all(Array.from({ length: 10 }, () => claimNext()));
    const ids = claimed.filter(Boolean).map((r) => r!.id);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
  });
});

describe("delivery outcomes", () => {
  it("marks sent, stores the provider id and wipes OTP text", async () => {
    const otp = await queue({ kind: "otp", encrypt: true, message: "code is 1234" });
    const driver = fakeDriver([{ outcome: "sent", providerMessageId: "3EB0A" }]);
    expect(await deliver((await claimNext())!, driver)).toBe("sent");
    expect(driver.calls[0]).toMatchObject({ jid: "919000000001@s.whatsapp.net", text: "code is 1234" });
    const done = await row(otp.id);
    expect(done).toMatchObject({ status: "sent", providerMessageId: "3EB0A", message: "", messageEncrypted: false });
  });

  it("retries a clear failure with backoff, then gives up after the last attempt", async () => {
    const r = await queue();
    const failing = fakeDriver(Array.from({ length: MAX_ATTEMPTS }, () => ({ outcome: "not_sent" as const, error: "not authenticated" })));
    let now = new Date(Date.now() + 1000);
    for (let i = 1; i < MAX_ATTEMPTS; i++) {
      expect(await deliver((await claimNext(now))!, failing, now)).toBe("retry");
      const waiting = await row(r.id);
      expect(waiting.status).toBe("pending");
      expect(waiting.nextAttemptAt.getTime()).toBe(now.getTime() + backoffMs(i));
      expect(await claimNext(now)).toBeNull();
      now = new Date(waiting.nextAttemptAt.getTime() + 1);
    }
    expect(await deliver((await claimNext(now))!, failing, now)).toBe("failed");
    expect(await row(r.id)).toMatchObject({ status: "failed", attempts: MAX_ATTEMPTS, lastError: "not authenticated" });
  });

  it("does not retry an uncertain send, and wipes an uncertain OTP", async () => {
    const otp = await queue({ kind: "otp", encrypt: true, priority: 100, message: "code is 9999" });
    const alert = await queue();
    const driver = fakeDriver([
      { outcome: "uncertain", error: "timed out" },
      { outcome: "uncertain", error: "timed out" },
    ]);
    await deliver((await claimNext())!, driver);
    await deliver((await claimNext())!, driver);
    expect(await row(otp.id)).toMatchObject({ status: "uncertain", message: "", messageEncrypted: false });
    expect(await row(alert.id)).toMatchObject({ status: "uncertain", message: alert.message });
    expect(await claimNext()).toBeNull();
  });

  it("fails an OTP instead of retrying it past its expiry", async () => {
    const now = new Date(Date.now() + 1000);
    const otp = await queue({ kind: "otp", encrypt: true, expiresAt: new Date(now.getTime() + 10_000) });
    await deliver((await claimNext(now))!, fakeDriver([{ outcome: "not_sent", error: "not authenticated" }]), now);
    expect(await row(otp.id)).toMatchObject({ status: "failed", message: "" });
  });

  it("sends attachments as files, PDFs as named documents", async () => {
    const pdf = await saveBuffer("receipts", Buffer.from("%PDF-1.4 test"), "pdf");
    await queue({ kind: "receipt_customer", attachmentPath: pdf, message: "your receipt" });
    const driver = fakeDriver([]);
    await deliver((await claimNext())!, driver);
    expect(driver.calls[0].file).toBe(path.join(dataRoot(), pdf));
    expect(driver.calls[0].filename).toBe("Comptech-receipt.pdf");
    expect(driver.calls[0].text).toBe("your receipt");
  });
});

describe("housekeeping", () => {
  it("turns rows left mid-send by a crash into uncertain, wiping OTP text", async () => {
    const otp = await queue({ kind: "otp", encrypt: true });
    const alert = await queue();
    await claimNext();
    await claimNext();
    expect(await recoverInterrupted()).toBe(2);
    expect(await row(otp.id)).toMatchObject({ status: "uncertain", message: "" });
    expect(await row(alert.id)).toMatchObject({ status: "uncertain", message: alert.message });
  });

  it("expires pending OTPs instead of sending them late", async () => {
    const otp = await queue({ kind: "otp", encrypt: true, expiresAt: new Date(Date.now() - 1000) });
    expect(await expireStale()).toBe(1);
    expect(await row(otp.id)).toMatchObject({ status: "failed", message: "", messageEncrypted: false });
  });

  it("records a heartbeat", async () => {
    const at = new Date();
    await heartbeat(at, true, { driver: "fake" });
    await heartbeat(at, false, { driver: "fake" });
    const [s] = await db().select().from(workerStatus);
    expect(s.whatsappAuthed).toBe(false);
  });
});

describe("wacli driver", () => {
  const driver = (timeoutMs?: number) => wacliDriver({ bin: FAKE, mediaRoots: "/srv/data", timeoutMs });
  const lastArgs = async () => {
    const lines = (await readFile(ARGS_LOG, "utf8")).trim().split("\n");
    return JSON.parse(lines.at(-1)!) as { args: string[]; mediaRoots: string };
  };

  beforeEach(async () => {
    await writeFile(ARGS_LOG, "");
    process.env.FAKE_WACLI_OUT = ARGS_LOG;
  });

  it("passes hostile text as one literal argument, never as an option or command", async () => {
    const text = `--to=evil@s.whatsapp.net "quoted" $(rm -rf /) \`id\`; echo hi\nline two`;
    const result = await driver().sendText("919000000001@s.whatsapp.net", text);
    expect(result).toEqual({ outcome: "sent", providerMessageId: "3EB0FAKE" });
    const { args, mediaRoots } = await lastArgs();
    expect(args).toEqual(["--json", "send", "text", "--to=919000000001@s.whatsapp.net", `--message=${text}`, "--no-preview"]);
    expect(mediaRoots).toBe("/srv/data");
  });

  it("sends files with caption, name and document mode", async () => {
    await driver().sendFile("919000000001@s.whatsapp.net", {
      path: "/srv/data/receipts/a.pdf",
      caption: "-x caption",
      filename: "Comptech-CMP-2026-0001.pdf",
      asDocument: true,
    });
    expect((await lastArgs()).args).toEqual([
      "--json",
      "send",
      "file",
      "--to=919000000001@s.whatsapp.net",
      "--file=/srv/data/receipts/a.pdf",
      "--caption=-x caption",
      "--filename=Comptech-CMP-2026-0001.pdf",
      "--as=document",
    ]);
  });

  it("classifies outcomes", async () => {
    process.env.FAKE_WACLI_MODE = "envelope";
    expect(await driver().sendText("1@s.whatsapp.net", "a")).toEqual({ outcome: "sent", providerMessageId: "3EB0ENV" });
    process.env.FAKE_WACLI_MODE = "logged_out";
    expect((await driver().sendText("1@s.whatsapp.net", "a")).outcome).toBe("not_sent");
    process.env.FAKE_WACLI_MODE = "disconnect";
    expect((await driver().sendText("1@s.whatsapp.net", "a")).outcome).toBe("uncertain");
    process.env.FAKE_WACLI_MODE = "hang";
    expect((await driver(500).sendText("1@s.whatsapp.net", "a")).outcome).toBe("uncertain");
    const missing = wacliDriver({ bin: "/nonexistent/wacli", mediaRoots: "/srv/data" });
    expect((await missing.sendText("1@s.whatsapp.net", "a")).outcome).toBe("not_sent");
  }, 20_000);

  it("reads auth status", async () => {
    expect((await driver().authStatus()).authed).toBe(true);
    process.env.FAKE_WACLI_MODE = "logged_out";
    expect((await driver().authStatus()).authed).toBe(false);
  });
});
