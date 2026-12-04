import { OtpError, sendOtp } from "@/lib/otp";
import { guardEngineerRequest, json } from "@/lib/request-guard";

const STATUS = {
  not_found: 404,
  wrong_state: 409,
  already_verified: 409,
  too_soon: 429,
  send_limit: 429,
} as const;

export async function POST(request: Request, ctx: RouteContext<"/api/jobs/[id]/otp/send">) {
  const guard = await guardEngineerRequest(request);
  if ("response" in guard) return guard.response;

  const { id } = await ctx.params;
  try {
    const res = await sendOtp({ engineer: guard.user, jobId: id });
    return json({ expiresAt: res.expiresAt, sendsLeft: res.sendsLeft, resendInSeconds: res.resendInSeconds });
  } catch (err) {
    if (err instanceof OtpError && err.code in STATUS) {
      const status = STATUS[err.code as keyof typeof STATUS];
      const retry = err.detail.retryAfterSeconds;
      return json(
        { error: err.message, code: err.code, retryAfterSeconds: retry },
        status,
        retry ? { "Retry-After": String(retry) } : {},
      );
    }
    console.error("otp send failed", err);
    return json({ error: "Could not send the code. Try again." }, 500);
  }
}
