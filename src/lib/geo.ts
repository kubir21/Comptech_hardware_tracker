/**
 * Arrival rules, kept pure so the boundary cases are unit-tested.
 * Distance decides on-site or off-site; poor GPS accuracy is flagged on its own
 * because a fix with a 2 km error circle can land near the pin by chance.
 * Neither condition ever blocks an arrival: the engineer may genuinely be there
 * (indoors, basement), so admins judge flagged cases from the distance and photo.
 */
export const ARRIVAL_RADIUS_M = 150;
export const LOW_ACCURACY_M = 150;

export type LatLng = { lat: number; lng: number };

const EARTH_RADIUS_M = 6_371_008.8;
const rad = (deg: number) => (deg * Math.PI) / 180;

export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type FlagReason = "off_site" | "low_accuracy";

export function classifyArrival(distanceM: number, accuracyM: number) {
  const reasons: FlagReason[] = [];
  if (distanceM > ARRIVAL_RADIUS_M) reasons.push("off_site");
  if (accuracyM > LOW_ACCURACY_M) reasons.push("low_accuracy");
  return { result: reasons.length ? ("flagged" as const) : ("verified" as const), reasons };
}
