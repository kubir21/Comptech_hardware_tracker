import "server-only";
import { and, eq, isNotNull, lte, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { jobs, whatsappOutbox, workerStatus, type OutboxRow } from "@/db/schema";
import { decryptMessage } from "@/lib/outbox-crypto";
import { toWhatsappJid } from "@/lib/phone";
import { resolveStored } from "@/lib/storage";
import type { SendResult, WhatsappDriver } from "@/lib/whatsapp/types";

/**
 * Outbox sending, one message at a time, by exactly one worker process.
 *
 * Claiming: one UPDATE ... WHERE id = (SELECT ... FOR UPDATE SKIP LOCKED) moves
 * the row to `sending` and commits BEFORE wacli runs, so a crash mid-send leaves
 * evidence (`sending`) instead of a silent retry. On the next start those rows
 * become `uncertain`.
 *
 * Retries happen only for `not_sent` results, with backoff, up to MAX_ATTEMPTS.
 * Uncertain messages wait for an admin. OTP rows (encrypted) are never resent by
 * anyone: the text is wiped as soon as the row is finished, and the engineer asks
 * for a new code or uses a signature.
 */
export const MAX_ATTEMPTS = 5;
const BACKOFF_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000];
export const WORKER_ID = "outbox";

export function backoffMs(attempts: number): number {
  return BACKOFF_MS[Math.min(Math.max(attempts - 1, 0), BACKOFF_MS.length - 1)];
}

/**
 * Rows a previous worker left mid-send: we cannot know whether they went out.
 * Called once at start-up while holding the single-worker lock, so every row
 * still in `sending` belongs to a dead worker; no time filter is needed.
 */
export async function recoverInterrupted(): Promise<number> {
  const rows = await db()
    .update(whatsappOutbox)
    .set({
      status: "uncertain",
      lastError: "worker stopped during the send; it may have gone out",
      message: sql`case when ${whatsappOutbox.messageEncrypted} then '' else ${whatsappOutbox.message} end`,
      messageEncrypted: false,
    })
    .where(eq(whatsappOutbox.status, "sending"))
    .returning({ id: whatsappOutbox.id });
  return rows.length;
}

/** Pending rows past their expiry (OTP codes) are failed and wiped, never sent late. */
export async function expireStale(now = new Date()): Promise<number> {
  const rows = await db()
    .update(whatsappOutbox)
    .set({ status: "failed", lastError: "expired before it could be sent", message: "", messageEncrypted: false })
    .where(
      and(eq(whatsappOutbox.status, "pending"), isNotNull(whatsappOutbox.expiresAt), lte(whatsappOutbox.expiresAt, now)),
    )
    .returning({ id: whatsappOutbox.id });
  return rows.length;
}

export async function claimNext(at?: Date): Promise<OutboxRow | null> {
  // Default to the database clock: rows are stamped with it on insert, and a JS
  // Date (millisecond precision) can sort just before a fresh microsecond stamp.
  const now = at ? sql`${at}::timestamptz` : sql`now()`;
  const result = await db().execute(sql`
    update whatsapp_outbox set status = 'sending', claimed_at = ${now}, attempts = attempts + 1
    where id = (
      select id from whatsapp_outbox
      where status = 'pending' and next_attempt_at <= ${now} and (expires_at is null or expires_at > ${now})
      order by priority desc, id
      limit 1
      for update skip locked
    )
    returning id`);
  const id = (result.rows[0] as { id: string | number } | undefined)?.id;
  if (id === undefined) return null;
  const [row] = await db().select().from(whatsappOutbox).where(eq(whatsappOutbox.id, Number(id)));
  return row ?? null;
}

async function filenameFor(row: OutboxRow): Promise<string | undefined> {
  if (!row.attachmentPath?.endsWith(".pdf")) return undefined;
  const [job] = row.jobId ? await db().select({ code: jobs.jobCode }).from(jobs).where(eq(jobs.id, row.jobId)) : [];
  return job ? `Comptech-${job.code}.pdf` : "Comptech-receipt.pdf";
}

async function attempt(row: OutboxRow, driver: WhatsappDriver): Promise<SendResult> {
  let text: string;
  try {
    text = row.messageEncrypted ? decryptMessage(row.message) : row.message;
  } catch {
    return { outcome: "not_sent", error: "stored message could not be decrypted (OUTBOX_KEY changed?)" };
  }
  const jid = toWhatsappJid(row.toPhone);
  try {
    if (!row.attachmentPath) return await driver.sendText(jid, text);
    const filename = await filenameFor(row);
    return await driver.sendFile(jid, {
      path: resolveStored(row.attachmentPath),
      caption: text,
      filename,
      asDocument: Boolean(filename),
    });
  } catch (err) {
    // A driver bug after spawning could mean the message left; do not guess.
    return { outcome: "uncertain", error: `send threw: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Sends one claimed row and records what happened. Returns the stored status. */
export async function deliver(row: OutboxRow, driver: WhatsappDriver, now = new Date()) {
  const result = await attempt(row, driver);
  // OTP text is wiped once the row is finished either way.
  const wipe = row.messageEncrypted ? { message: "", messageEncrypted: false } : {};

  if (result.outcome === "sent") {
    await db()
      .update(whatsappOutbox)
      .set({ status: "sent", sentAt: now, providerMessageId: result.providerMessageId, lastError: null, ...wipe })
      .where(eq(whatsappOutbox.id, row.id));
    return "sent" as const;
  }
  if (result.outcome === "uncertain") {
    await db()
      .update(whatsappOutbox)
      .set({ status: "uncertain", lastError: result.error, ...wipe })
      .where(eq(whatsappOutbox.id, row.id));
    return "uncertain" as const;
  }

  const expired = row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime() + backoffMs(row.attempts);
  if (row.attempts >= MAX_ATTEMPTS || expired) {
    await db()
      .update(whatsappOutbox)
      .set({ status: "failed", lastError: result.error, ...wipe })
      .where(eq(whatsappOutbox.id, row.id));
    return "failed" as const;
  }
  await db()
    .update(whatsappOutbox)
    .set({ status: "pending", lastError: result.error, nextAttemptAt: new Date(now.getTime() + backoffMs(row.attempts)) })
    .where(eq(whatsappOutbox.id, row.id));
  return "retry" as const;
}

export async function heartbeat(now: Date, whatsappAuthed: boolean | null, detail: Record<string, unknown>) {
  await db()
    .insert(workerStatus)
    .values({ id: WORKER_ID, heartbeatAt: now, whatsappAuthed, detail })
    .onConflictDoUpdate({ target: workerStatus.id, set: { heartbeatAt: now, whatsappAuthed, detail } });
}
