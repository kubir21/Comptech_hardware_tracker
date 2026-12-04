import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "@/lib/env";

/**
 * Uploaded proof (photos, signatures, receipts) lives on local disk, outside the
 * release folder. The database stores only a relative path made of a fixed folder
 * plus a random UUID name we generated, and every read re-validates that shape,
 * so a tampered database value or request can never point outside DATA_DIR.
 */
export type StoredDir = "photos" | "signatures" | "receipts";
export type StoredExt = "jpg" | "png" | "pdf";

const SHAPE = /^(photos|signatures|receipts)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|pdf)$/;

export function dataRoot(): string {
  return path.resolve(env().DATA_DIR);
}

export function resolveStored(rel: string): string {
  if (!SHAPE.test(rel)) throw new Error("Invalid stored file path");
  const root = dataRoot();
  const full = path.resolve(root, rel);
  if (!full.startsWith(root + path.sep)) throw new Error("Invalid stored file path");
  return full;
}

export async function saveBuffer(dir: StoredDir, data: Buffer, ext: StoredExt): Promise<string> {
  const rel = `${dir}/${randomUUID()}.${ext}`;
  const full = resolveStored(rel);
  await mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
  // "wx" refuses to overwrite, so a name collision can never replace proof.
  await writeFile(full, data, { flag: "wx", mode: 0o600 });
  return rel;
}

export async function readStored(rel: string): Promise<Buffer> {
  return readFile(resolveStored(rel));
}

export async function removeStored(rel: string | null | undefined): Promise<void> {
  if (!rel) return;
  await unlink(resolveStored(rel)).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") throw err;
  });
}
