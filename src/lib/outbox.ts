import "server-only";
import { and, eq } from "drizzle-orm";
import { whatsappOutbox } from "@/db/schema";
import type { Db } from "@/db/client";
import { encryptMessage } from "@/lib/outbox-crypto";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type EnqueueInput = {
  jobId: string | null;
  kind: string;
  toPhone: string;
  message: string;
  attachmentPath?: string;
  priority?: number;
  expiresAt?: Date;
  // Same key twice enqueues once, so a retried request cannot double-send.
  dedupeKey: string;
  // Store the text encrypted (used for one-time codes).
  encrypt?: boolean;
};

/** Always called inside the transaction that caused the message. */
export async function enqueue(tx: Tx | Db, input: EnqueueInput): Promise<void> {
  await tx
    .insert(whatsappOutbox)
    .values({
      jobId: input.jobId,
      kind: input.kind,
      toPhone: input.toPhone,
      message: input.encrypt ? encryptMessage(input.message) : input.message,
      messageEncrypted: input.encrypt ?? false,
      attachmentPath: input.attachmentPath,
      priority: input.priority ?? 0,
      expiresAt: input.expiresAt,
      dedupeKey: input.dedupeKey,
    })
    .onConflictDoNothing({ target: whatsappOutbox.dedupeKey });
}

/**
 * Withdraws messages of one kind that have not been picked up yet and wipes
 * their text. A message already being sent (`sending`) cannot be recalled.
 */
export async function cancelPending(tx: Tx | Db, jobId: string, kind: string, reason: string): Promise<void> {
  await tx
    .update(whatsappOutbox)
    .set({ status: "cancelled", message: "", messageEncrypted: false, lastError: reason })
    .where(and(eq(whatsappOutbox.jobId, jobId), eq(whatsappOutbox.kind, kind), eq(whatsappOutbox.status, "pending")));
}
