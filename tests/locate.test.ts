import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocateError, locate } from "@/lib/client/locate";

type Ok = (p: GeolocationPosition) => void;
type Fail = (e: GeolocationPositionError) => void;

let ok: Ok;
let fail: Fail;
const clearWatch = vi.fn();

const fix = (accuracy: number, lat = 28.5, lng = 77.2) =>
  ({ coords: { latitude: lat, longitude: lng, accuracy } }) as GeolocationPosition;
const err = (code: number) =>
  ({ code, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }) as GeolocationPositionError;

beforeEach(() => {
  vi.useFakeTimers();
  clearWatch.mockClear();
  vi.stubGlobal("navigator", {
    geolocation: {
      watchPosition: (s: Ok, f: Fail) => {
        ok = s;
        fail = f;
        return 7;
      },
      clearWatch,
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("locate", () => {
  it("returns immediately once a reading is accurate enough, and stops watching", async () => {
    const p = locate({ goodEnoughM: 25 });
    ok(fix(180));
    ok(fix(40));
    ok(fix(12));
    await expect(p).resolves.toMatchObject({ accuracy: 12 });
    expect(clearWatch).toHaveBeenCalledWith(7);
  });

  it("keeps the most accurate reading when time runs out", async () => {
    const p = locate({ maxWaitMs: 20_000, goodEnoughM: 5 });
    ok(fix(300));
    ok(fix(60));
    ok(fix(90)); // worse than the best so far, must not replace it
    vi.advanceTimersByTime(20_000);
    await expect(p).resolves.toMatchObject({ accuracy: 60 });
  });

  it("reports progress only when accuracy improves", () => {
    const seen: number[] = [];
    locate({ onProgress: (r) => seen.push(r.accuracy), goodEnoughM: 1 });
    ok(fix(200));
    ok(fix(250));
    ok(fix(80));
    expect(seen).toEqual([200, 80]);
  });

  it("fails at once when permission is denied", async () => {
    const p = locate();
    fail(err(1));
    await expect(p).rejects.toMatchObject({ kind: "denied" });
    expect(clearWatch).toHaveBeenCalled();
  });

  it("explains an unavailable position and a plain timeout", async () => {
    const a = locate({ maxWaitMs: 1000 });
    fail(err(2));
    vi.advanceTimersByTime(1000);
    await expect(a).rejects.toMatchObject({ kind: "unavailable" });

    const b = locate({ maxWaitMs: 1000 });
    vi.advanceTimersByTime(1000);
    await expect(b).rejects.toMatchObject({ kind: "timeout" });
  });

  it("rejects cleanly where geolocation does not exist", async () => {
    vi.stubGlobal("navigator", {});
    const e = await locate().catch((x) => x);
    expect(e).toBeInstanceOf(LocateError);
    expect(e.kind).toBe("unsupported");
  });

  it("a late fix after finishing cannot resolve twice or throw", async () => {
    const p = locate({ goodEnoughM: 25 });
    ok(fix(10));
    await p;
    expect(() => ok(fix(5))).not.toThrow();
  });
});
