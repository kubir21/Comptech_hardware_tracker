import "server-only";
import { NextResponse } from "next/server";
import { getSessionUser, type SessionUser } from "@/lib/auth/session";
import { isSameOrigin } from "@/lib/origin";

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

/**
 * Common gate for engineer-only mutation endpoints: same-origin, signed in, and
 * the engineer role. Returns either the user or the response to send back.
 */
export async function guardEngineerRequest(
  request: Request,
): Promise<{ user: SessionUser } | { response: Response }> {
  if (!isSameOrigin(request)) return { response: json({ error: "Forbidden" }, 403) };
  const user = await getSessionUser();
  if (!user) return { response: json({ error: "Sign in again to continue." }, 401) };
  if (user.role !== "engineer") return { response: json({ error: "Forbidden" }, 403) };
  return { user };
}
