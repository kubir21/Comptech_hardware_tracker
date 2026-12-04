import { z } from "zod";
import { CompletionError, recordCompletion } from "@/lib/completion";
import { guardEngineerRequest, json } from "@/lib/request-guard";

// Completion photo plus an optional signature image.
const MAX_BODY_BYTES = 10 * 1024 * 1024;

const number = (min: number, max: number) =>
  z.string().trim().min(1).transform(Number).pipe(z.number().finite().min(min).max(max));

const fields = z.object({
  lat: number(-90, 90),
  lng: number(-180, 180),
  accuracy: number(0, 100_000),
  captureMethod: z.enum(["camera", "file_input"]),
  receiverName: z.string().max(400),
  notes: z.string().max(4000).optional(),
  verificationMethod: z.enum(["otp", "signature"]),
});

const STATUS = {
  not_found: 404,
  not_arrived: 409,
  otp_required: 409,
  invalid_photo: 422,
  invalid_signature: 422,
  invalid_input: 422,
} as const;

export async function POST(request: Request, ctx: RouteContext<"/api/jobs/[id]/complete">) {
  const guard = await guardEngineerRequest(request);
  if ("response" in guard) return guard.response;

  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) {
    return json({ error: "The upload is too large." }, 413);
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "Could not read the upload." }, 400);
  }

  const parsed = fields.safeParse({
    lat: form.get("lat"),
    lng: form.get("lng"),
    accuracy: form.get("accuracy"),
    captureMethod: form.get("captureMethod"),
    receiverName: form.get("receiverName") ?? "",
    notes: form.get("notes") ?? undefined,
    verificationMethod: form.get("verificationMethod"),
  });
  const photo = form.get("photo");
  const signature = form.get("signature");
  if (!parsed.success || !(photo instanceof File)) {
    return json({ error: "Location, photo and verification are required." }, 400);
  }
  if (parsed.data.verificationMethod === "signature" && !(signature instanceof File)) {
    return json({ error: "Please sign in the box before continuing." }, 400);
  }

  const { id } = await ctx.params;
  try {
    const summary = await recordCompletion({
      engineer: guard.user,
      jobId: id,
      lat: parsed.data.lat,
      lng: parsed.data.lng,
      accuracyM: parsed.data.accuracy,
      captureMethod: parsed.data.captureMethod,
      photo: Buffer.from(await photo.arrayBuffer()),
      receiverName: parsed.data.receiverName,
      notes: parsed.data.notes,
      verification:
        parsed.data.verificationMethod === "otp"
          ? { method: "otp" }
          : { method: "signature", png: Buffer.from(await (signature as File).arrayBuffer()) },
    });
    return json(summary);
  } catch (err) {
    if (err instanceof CompletionError) return json({ error: err.message, code: err.code }, STATUS[err.code]);
    console.error("complete failed", err);
    return json({ error: "Could not complete the job. Try again." }, 500);
  }
}
