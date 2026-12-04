import { z } from "zod";
import { ArrivalError, recordArrival } from "@/lib/arrival";
import { guardEngineerRequest, json } from "@/lib/request-guard";

const MAX_BODY_BYTES = 9 * 1024 * 1024;

const number = (min: number, max: number) =>
  z.string().trim().min(1).transform(Number).pipe(z.number().finite().min(min).max(max));

const fields = z.object({
  lat: number(-90, 90),
  lng: number(-180, 180),
  accuracy: number(0, 100_000),
  captureMethod: z.enum(["camera", "file_input"]),
});

export async function POST(request: Request, ctx: RouteContext<"/api/jobs/[id]/arrive">) {
  const guard = await guardEngineerRequest(request);
  if ("response" in guard) return guard.response;
  const { user } = guard;

  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return json({ error: "The photo is too large (8 MB maximum)." }, 413);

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
  });
  const photo = form.get("photo");
  if (!parsed.success || !(photo instanceof File)) {
    return json({ error: "Location and photo are required." }, 400);
  }

  const { id } = await ctx.params;
  try {
    const summary = await recordArrival({
      engineer: user,
      jobId: id,
      lat: parsed.data.lat,
      lng: parsed.data.lng,
      accuracyM: parsed.data.accuracy,
      captureMethod: parsed.data.captureMethod,
      photo: Buffer.from(await photo.arrayBuffer()),
    });
    return json(summary);
  } catch (err) {
    if (err instanceof ArrivalError) {
      return json({ error: err.message }, err.code === "invalid_photo" ? 422 : 404);
    }
    console.error("arrive failed", err);
    return json({ error: "Could not record your arrival. Try again." }, 500);
  }
}
