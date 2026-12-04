import { getSessionUser } from "@/lib/auth/session";
import { getJobFor, getProofFor } from "@/lib/jobs";
import { readStored } from "@/lib/storage";

/**
 * Proof files are served only through here, after the same ownership check as the
 * job page. The URL never contains a path: `kind` picks a column from a fixed
 * list, and the stored path is re-validated again inside readStored().
 */
const KINDS = {
  "arrival-photo": { column: "arrivalPhotoPath", type: "image/jpeg" },
  "completion-photo": { column: "completionPhotoPath", type: "image/jpeg" },
  signature: { column: "signaturePath", type: "image/png" },
  receipt: { column: "pdfPath", type: "application/pdf" },
} as const;

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

export async function GET(_request: Request, ctx: RouteContext<"/api/jobs/[id]/files/[kind]">) {
  const user = await getSessionUser();
  if (!user) return new Response("Unauthorized", { status: 401, headers: { "Cache-Control": "no-store" } });

  const { id, kind } = await ctx.params;
  if (!Object.hasOwn(KINDS, kind)) return notFound();
  const spec = KINDS[kind as keyof typeof KINDS];

  const proof = await getProofFor(user, id);
  const rel = proof?.[spec.column];
  if (!rel) return notFound();

  let data: Buffer;
  try {
    data = await readStored(rel);
  } catch {
    return notFound();
  }
  // Receipts download under the job code; job codes are [A-Z0-9-] only, so the
  // header value needs no escaping.
  let disposition = "inline";
  if (kind === "receipt") {
    const row = await getJobFor(user, id);
    disposition = `attachment; filename="Comptech-${row?.job.jobCode ?? "receipt"}.pdf"`;
  }
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": spec.type,
      "Content-Length": String(data.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": disposition,
    },
  });
}
