/**
 * Browser-side GPS helper. A single getCurrentPosition often returns a coarse
 * cell/Wi-Fi fix first, so we watch for a few seconds and keep the most accurate
 * reading. The server still recomputes distance and decides the result; this only
 * supplies the best raw coordinates the phone can give.
 */
export type Reading = { lat: number; lng: number; accuracy: number; at: number };

export type LocateErrorKind = "denied" | "unavailable" | "timeout" | "unsupported";

export class LocateError extends Error {
  constructor(
    readonly kind: LocateErrorKind,
    message: string,
  ) {
    super(message);
  }
}

export const LOCATE_HELP: Record<LocateErrorKind, string> = {
  denied:
    "Location access is blocked. Allow location for this site in your browser or phone settings, then try again.",
  unavailable: "Your phone could not find its location. Move near a window or outdoors and try again.",
  timeout: "Could not get a location fix in time. Check that location is turned on and try again.",
  unsupported: "This browser cannot share its location. Open the app in Chrome or Safari over HTTPS.",
};

// Geolocation spec error codes (GeolocationPositionError.PERMISSION_DENIED / POSITION_UNAVAILABLE).
const PERMISSION_DENIED = 1;
const POSITION_UNAVAILABLE = 2;

export function locate(opts: {
  maxWaitMs?: number;
  goodEnoughM?: number;
  onProgress?: (best: Reading) => void;
} = {}): Promise<Reading> {
  const { maxWaitMs = 20_000, goodEnoughM = 25, onProgress } = opts;

  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new LocateError("unsupported", LOCATE_HELP.unsupported));
      return;
    }

    let best: Reading | null = null;
    let lastError: GeolocationPositionError | null = null;
    let finished = false;

    const finish = (fn: () => void) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      navigator.geolocation.clearWatch(watchId);
      fn();
    };

    const timer = setTimeout(() => {
      finish(() => {
        if (best) resolve(best);
        // Compare against the spec's numeric codes; with no error at all this must fall through to "timeout".
        else if (lastError && lastError.code === PERMISSION_DENIED) reject(new LocateError("denied", LOCATE_HELP.denied));
        else if (lastError && lastError.code === POSITION_UNAVAILABLE) {
          reject(new LocateError("unavailable", LOCATE_HELP.unavailable));
        } else reject(new LocateError("timeout", LOCATE_HELP.timeout));
      });
    }, maxWaitMs);

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const reading: Reading = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          at: Date.now(),
        };
        if (!best || reading.accuracy < best.accuracy) {
          best = reading;
          onProgress?.(reading);
        }
        if (reading.accuracy <= goodEnoughM) finish(() => resolve(best as Reading));
      },
      (err) => {
        lastError = err;
        // Permission denial will not fix itself; stop waiting.
        if (err.code === PERMISSION_DENIED) finish(() => reject(new LocateError("denied", LOCATE_HELP.denied)));
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: maxWaitMs },
    );
  });
}

const STALE_READING_MS = 3 * 60 * 1000;

/** A reading from several minutes ago no longer says where the engineer stands; take a new one. */
export async function ensureFresh(reading: Reading, maxAgeMs = STALE_READING_MS): Promise<Reading> {
  return Date.now() - reading.at > maxAgeMs ? locate() : reading;
}
