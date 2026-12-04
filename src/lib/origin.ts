import "server-only";
import { env } from "@/lib/env";

/**
 * CSRF defence for route handlers (server actions are checked by Next itself).
 * Cookies are SameSite=Lax, and this additionally requires the Origin header of
 * every mutation to match the configured app origin.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return origin !== null && origin === new URL(env().APP_ORIGIN).origin;
}
