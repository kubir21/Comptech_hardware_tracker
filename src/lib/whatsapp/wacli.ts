import { execFile } from "node:child_process";
import type { AuthStatus, FileSend, SendResult, WhatsappDriver } from "./types";

/**
 * Sends through the wacli CLI (github.com/openclaw/wacli).
 *
 * - execFile, never a shell, and every value as one `--flag=value` argument, so
 *   message text containing quotes, `$()`, newlines or a leading `--` stays text
 *   and can never become an option or a command.
 * - Recipients are full JIDs (`<digits>@s.whatsapp.net`) so wacli never matches a
 *   contact or group by name.
 * - `sync --follow` runs separately under PM2 and owns the WhatsApp session; these
 *   commands are delegated to it.
 *
 * Outcome rules follow wacli's documented behaviour: JSON `sent: true` means
 * WhatsApp accepted the send. A dropped connection can happen after the frame was
 * submitted, so anything that is not a recognised pre-send refusal counts as
 * uncertain and is not retried automatically.
 */
export type WacliOptions = {
  bin: string;
  // Absolute directories wacli may upload from (WACLI_MEDIA_ROOTS); our DATA_DIR.
  mediaRoots: string;
  timeoutMs?: number;
};

// Failures wacli reports before anything is handed to WhatsApp.
const PRE_SEND = [
  /not (authenticated|logged in|paired)/i,
  /logged out/i,
  /no (device|session)/i,
  /WACLI_MEDIA_ROOTS|outside .*roots/i,
  /no such file/i,
  /not on whatsapp|not a whatsapp user|invalid (jid|recipient|phone)/i,
  /unknown (flag|command)|flag provided but not defined/i,
  /read-only/i,
  /own (phone|number)|allow-self/i,
  /store is locked|lock held/i,
];

type ExecOutcome = { code: number | null; stdout: string; stderr: string; spawnError?: NodeJS.ErrnoException; killed: boolean };

function run(opts: WacliOptions, args: string[], timeoutMs: number): Promise<ExecOutcome> {
  return new Promise((resolve) => {
    execFile(
      opts.bin,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024,
        env: { ...process.env, WACLI_MEDIA_ROOTS: opts.mediaRoots },
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        const e = err as (NodeJS.ErrnoException & { code?: number | string; killed?: boolean; signal?: string }) | null;
        if (e && typeof e.code === "string") {
          resolve({ code: null, stdout, stderr, spawnError: e, killed: false });
          return;
        }
        resolve({
          code: e ? (typeof e.code === "number" ? e.code : 1) : 0,
          stdout,
          stderr,
          killed: Boolean(e?.killed || e?.signal),
        });
      },
    );
  });
}

function parseJson(stdout: string): Record<string, unknown> | null {
  const text = stdout.trim();
  if (!text) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// wacli may print the fields directly or inside a `data` envelope.
function field(obj: Record<string, unknown> | null, names: string[]): unknown {
  if (!obj) return undefined;
  const data = obj.data && typeof obj.data === "object" ? (obj.data as Record<string, unknown>) : {};
  for (const n of names) {
    if (obj[n] !== undefined) return obj[n];
    if (data[n] !== undefined) return data[n];
  }
  return undefined;
}

// Keep stored errors short and free of message text (wacli does not echo it, but be safe).
const brief = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 300);

export function classify(result: ExecOutcome): SendResult {
  if (result.spawnError) {
    return { outcome: "not_sent", error: `wacli could not start: ${result.spawnError.code ?? result.spawnError.message}` };
  }
  if (result.killed) return { outcome: "uncertain", error: "wacli timed out; the message may have been sent" };

  const json = parseJson(result.stdout);
  if (result.code === 0) {
    if (field(json, ["sent"]) === true) {
      const id = field(json, ["id", "message_id", "messageId"]);
      return { outcome: "sent", providerMessageId: typeof id === "string" ? id : null };
    }
    return { outcome: "uncertain", error: `wacli exited 0 without confirming the send: ${brief(result.stdout)}` };
  }

  const errorText = brief([String(field(json, ["error"]) ?? ""), result.stderr].filter(Boolean).join(" "));
  if (PRE_SEND.some((re) => re.test(errorText))) return { outcome: "not_sent", error: errorText || `exit ${result.code}` };
  return { outcome: "uncertain", error: errorText || `wacli exited ${result.code}` };
}

export function wacliDriver(opts: WacliOptions): WhatsappDriver {
  const timeout = opts.timeoutMs ?? 120_000;
  return {
    name: "wacli",
    async sendText(jid, text) {
      return classify(await run(opts, ["--json", "send", "text", `--to=${jid}`, `--message=${text}`, "--no-preview"], timeout));
    },
    async sendFile(jid, file: FileSend) {
      const args = ["--json", "send", "file", `--to=${jid}`, `--file=${file.path}`, `--caption=${file.caption}`];
      if (file.filename) args.push(`--filename=${file.filename}`);
      if (file.asDocument) args.push("--as=document");
      return classify(await run(opts, args, timeout));
    },
    async authStatus(): Promise<AuthStatus> {
      const r = await run(opts, ["--json", "auth", "status"], 20_000);
      if (r.spawnError) return { authed: null, detail: `wacli could not start: ${r.spawnError.code}` };
      const json = parseJson(r.stdout);
      const authed = field(json, ["authenticated", "authed", "logged_in", "loggedIn"]);
      if (typeof authed === "boolean") return { authed, detail: authed ? "linked" : "not linked" };
      return { authed: null, detail: brief(r.stderr || r.stdout) || `exit ${r.code}` };
    },
  };
}
