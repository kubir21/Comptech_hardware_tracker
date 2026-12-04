/**
 * What a send attempt tells the worker.
 *
 * - `sent`: WhatsApp accepted the message (not proof the recipient's phone got it).
 * - `not_sent`: failed before anything left this server; safe to retry.
 * - `uncertain`: the message may have gone out (timeout, dropped connection).
 *   The worker never retries these on its own, because a retry could send the
 *   same message twice.
 */
export type SendResult =
  | { outcome: "sent"; providerMessageId: string | null }
  | { outcome: "not_sent"; error: string }
  | { outcome: "uncertain"; error: string };

export type AuthStatus = { authed: boolean | null; detail: string };

export type FileSend = { path: string; caption: string; filename?: string; asDocument?: boolean };

export interface WhatsappDriver {
  readonly name: string;
  sendText(jid: string, text: string): Promise<SendResult>;
  sendFile(jid: string, file: FileSend): Promise<SendResult>;
  authStatus(): Promise<AuthStatus>;
}
