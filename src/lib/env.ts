import "server-only";
import { z } from "zod";

// Validated once, lazily, so `next build` does not need production secrets.
const schema = z.object({
  DATABASE_URL: z.string().min(1),
  // Exact origin the app is served from; mutations from other origins are refused.
  APP_ORIGIN: z.string().url(),
  // Where photos, signatures and PDFs live. Must be outside the release folder.
  DATA_DIR: z.string().min(1),
  // HMAC key for OTP hashes. Rotating it invalidates any code currently outstanding.
  OTP_SECRET: z.string().min(32, "must be at least 32 characters"),
  // AES-256 key (base64, 32 bytes) protecting OTP text while it waits in the outbox.
  OUTBOX_KEY: z.string().refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64 encoded"),
  WHATSAPP_DRIVER: z.enum(["log", "wacli"]).default("log"),
  // Path to the wacli binary; a pinned release on the server, not whatever is on PATH.
  WACLI_BIN: z.string().min(1).default("wacli"),
  NODE_ENV: z.string().optional(),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(
      `Invalid environment: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  }
  if (parsed.data.NODE_ENV === "production" && parsed.data.WHATSAPP_DRIVER === "log") {
    throw new Error("WHATSAPP_DRIVER=log is for development only and is refused in production");
  }
  cached = parsed.data;
  return cached;
}
