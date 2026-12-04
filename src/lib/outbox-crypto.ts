import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "@/lib/env";

/**
 * OTP text sits in whatsapp_outbox until the worker sends it. It is stored
 * encrypted (AES-256-GCM) so a database dump or a stray SELECT does not reveal a
 * live code, which would defeat hashing the code in job_proofs. The additional
 * authenticated data ties the ciphertext to this table, and the format is
 * versioned so the scheme can change later.
 */
const AAD = Buffer.from("whatsapp_outbox:v1");

const key = () => Buffer.from(env().OUTBOX_KEY, "base64");

export function encryptMessage(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(AAD);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

export function decryptMessage(stored: string): string {
  const [version, iv, tag, ct] = stored.split(".");
  if (version !== "v1" || !iv || !tag || !ct) throw new Error("Unsupported encrypted message format");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  decipher.setAAD(AAD);
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
}
