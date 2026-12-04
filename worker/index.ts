/**
 * Background worker: builds PDF receipts and sends the WhatsApp outbox.
 *
 * Run with `pnpm worker` (PM2 in production). Exactly one instance may run: a
 * Postgres advisory lock held on a dedicated connection enforces it, so a second
 * copy started by mistake exits instead of racing the first one.
 *
 * Loop (every 2 s): expire stale OTPs, build any missing receipts, then send due
 * messages one by one with a 2 s gap, OTPs first. SIGINT/SIGTERM finish the
 * current send before exiting, so a deploy never leaves a row in `sending`.
 */
import path from "node:path";
import { Client } from "pg";
import { env } from "@/lib/env";
import { claimNext, deliver, expireStale, heartbeat, recoverInterrupted } from "@/lib/outbox-worker";
import { generateReceipt, jobsNeedingReceipt } from "@/lib/receipts";
import { logDriver } from "@/lib/whatsapp/log";
import type { AuthStatus, WhatsappDriver } from "@/lib/whatsapp/types";
import { wacliDriver } from "@/lib/whatsapp/wacli";

const POLL_MS = 2_000;
const SEND_GAP_MS = 2_000;
const AUTH_CHECK_MS = 60_000;
const RECEIPT_RETRY_MS = 5 * 60_000;
// Arbitrary constant naming this lock; any second worker contends on the same key.
const LOCK_KEY = 7_412_016;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (msg: string) => console.log(`${new Date().toISOString()} [worker] ${msg}`);

function makeDriver(): WhatsappDriver {
  const e = env();
  if (e.WHATSAPP_DRIVER === "log") return logDriver;
  return wacliDriver({ bin: e.WACLI_BIN, mediaRoots: path.resolve(e.DATA_DIR) });
}

async function main() {
  const e = env();
  const lock = new Client({ connectionString: e.DATABASE_URL });
  await lock.connect();
  const { rows } = await lock.query<{ ok: boolean }>("select pg_try_advisory_lock($1) as ok", [LOCK_KEY]);
  if (!rows[0]?.ok) {
    log("another worker is already running; exiting");
    await lock.end();
    process.exit(1);
  }

  const driver = makeDriver();
  log(`started with driver=${driver.name}`);

  let stopping = false;
  const stop = (signal: string) => {
    log(`${signal} received; finishing the current step`);
    stopping = true;
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));

  const recovered = await recoverInterrupted();
  if (recovered) log(`${recovered} message(s) were mid-send when the last worker stopped; marked uncertain`);

  let auth: AuthStatus = { authed: null, detail: "not checked yet" };
  let lastAuthCheck = 0;
  const receiptBackoff = new Map<string, number>();
  const stats = { sent: 0, failed: 0, uncertain: 0 };

  while (!stopping) {
    const now = Date.now();
    try {
      if (now - lastAuthCheck >= AUTH_CHECK_MS) {
        auth = await driver.authStatus();
        lastAuthCheck = now;
        if (auth.authed === false) log(`WhatsApp is not linked: ${auth.detail}`);
      }
      await heartbeat(new Date(), auth.authed, { driver: driver.name, auth: auth.detail, ...stats });

      const expired = await expireStale();
      if (expired) log(`${expired} message(s) expired before sending`);

      for (const jobId of await jobsNeedingReceipt()) {
        if (stopping) break;
        if ((receiptBackoff.get(jobId) ?? 0) > Date.now()) continue;
        try {
          const outcome = await generateReceipt(jobId);
          receiptBackoff.delete(jobId);
          if (outcome === "generated") log(`receipt built for job ${jobId}`);
        } catch (err) {
          // Completion stays valid without a PDF; try again later, keep the loop alive.
          receiptBackoff.set(jobId, Date.now() + RECEIPT_RETRY_MS);
          log(`receipt failed for job ${jobId}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      while (!stopping) {
        const row = await claimNext();
        if (!row) break;
        const status = await deliver(row, driver);
        // Log ids and kinds only: message text can hold a one-time code.
        log(`message ${row.id} (${row.kind}) -> ${status}`);
        if (status === "sent") stats.sent++;
        if (status === "failed") stats.failed++;
        if (status === "uncertain") stats.uncertain++;
        await sleep(SEND_GAP_MS);
      }
    } catch (err) {
      log(`loop error: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!stopping) await sleep(POLL_MS);
  }

  await lock.query("select pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => {});
  await lock.end();
  log("stopped");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
