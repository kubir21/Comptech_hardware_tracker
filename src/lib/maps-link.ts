/**
 * Extracts coordinates from a pasted Google Maps link.
 *
 * Confidence matters because only some formats name the actual place:
 *  - "pin":    !3d/!4d in a place URL is the dropped pin. Trusted.
 *  - "query":  ?q=lat,lng style parameters the sender typed. Trusted.
 *  - "center": @lat,lng is just the map viewport centre. Shown to the admin as
 *              a suggestion that must be confirmed, never saved silently.
 */
export type MapsPoint = { lat: number; lng: number; confidence: "pin" | "query" | "center" };

const COORD = String.raw`(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)`;

function valid(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

export function parseMapsUrl(raw: string): MapsPoint | null {
  let text = raw;
  try {
    text = decodeURIComponent(raw);
  } catch {
    // keep the raw text; an invalid escape should not stop coordinate matching
  }

  const pin = text.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (pin && valid(+pin[1], +pin[2])) return { lat: +pin[1], lng: +pin[2], confidence: "pin" };

  const query = text.match(new RegExp(String.raw`[?&](?:q|query|ll|destination|daddr)=${COORD}`));
  if (query && valid(+query[1], +query[2])) {
    return { lat: +query[1], lng: +query[2], confidence: "query" };
  }

  const center = text.match(new RegExp(String.raw`/@${COORD}`));
  if (center && valid(+center[1], +center[2])) {
    return { lat: +center[1], lng: +center[2], confidence: "center" };
  }
  return null;
}

// Only these hosts are ever fetched. Hostnames, not IPs, so a pasted link can
// not point the server at internal addresses (SSRF).
const SHORT_HOSTS = new Set(["maps.app.goo.gl", "goo.gl"]);
const MAPS_HOSTS = new Set([
  "www.google.com",
  "google.com",
  "maps.google.com",
  "www.google.co.in",
  "google.co.in",
]);
const MAX_HOPS = 5;

export async function resolveMapsLink(
  input: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MapsPoint | null> {
  const direct = parseMapsUrl(input);
  if (direct && direct.confidence !== "center") return direct;

  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return direct;
  }

  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const allowed = url.protocol === "https:" && (SHORT_HOSTS.has(url.hostname) || MAPS_HOSTS.has(url.hostname));
    if (!allowed) return direct;

    const parsed = parseMapsUrl(url.toString());
    if (parsed && parsed.confidence !== "center") return parsed;
    if (!SHORT_HOSTS.has(url.hostname) && hop > 0) return parsed ?? direct;

    const res = await fetchImpl(url, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
      headers: { "user-agent": "Mozilla/5.0 (compatible; ComptechFieldTracker)" },
    }).catch(() => null);
    if (!res) return direct;
    // Never read the body: only the redirect target matters.
    res.body?.cancel().catch(() => {});

    const location = res.headers.get("location");
    if (res.status < 300 || res.status >= 400 || !location) return parsed ?? direct;
    try {
      url = new URL(location, url);
    } catch {
      return direct;
    }
  }
  return direct;
}
