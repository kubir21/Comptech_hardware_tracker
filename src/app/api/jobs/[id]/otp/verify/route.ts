import { z } from "zod";
import { OtpError, verifyOtp } from "@/lib/otp";
import { guardEngineerRequest, json } from "@/lib/request-guard";

const body = z.object({ code: z.string().max(16) });

const STATUS = {
  not_found: 404,
  wrong_state: 409,
  no_code: 409,
  expired: 410,
  locked: 429,
  wrong_code: 422,
} as const;

export async function POST(request: Request, ctx: RouteContext<"/api/jobs/[id]/otp/verify">) {
  const guard = await guardEngineerRequest(request);
  if ("response" in guard) return guard.response;

  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ error: "Enter the 4-digit code." }, 400);

  const { id } = await ctx.params;
  try {
    await verifyOtp({ engineer: guard.user, jobId: id, code: parsed.data.code.trim() });
    return json({ verified: true });
  } catch (err) {
    if (err instanceof OtpError) {
      // A second tap after success is harmless: report it as verified.
      if (err.code === "already_verified") return json({ verified: true });
      return json({ error: err.message, code: err.code, attemptsLeft: err.detail.attemptsLeft }, STATUS[err.code as keyof typeof STATUS] ?? 400);
    }
    console.error("otp verify failed", err);
    return json({ error: "Could not check the code. Try again." }, 500);
  }
}
