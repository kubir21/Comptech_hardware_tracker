import { describe, expect, it } from "vitest";
import { ARRIVAL_RADIUS_M, classifyArrival, haversineMeters } from "@/lib/geo";

const site = { lat: 28.5494, lng: 77.2519 };
// 1 degree of latitude is about 111,195 m, so this offsets north by a known distance.
const north = (m: number) => ({ lat: site.lat + m / 111_195, lng: site.lng });

describe("haversineMeters", () => {
  it("is zero for the same point and symmetric", () => {
    expect(haversineMeters(site, site)).toBe(0);
    const a = { lat: 28.6139, lng: 77.209 };
    const b = { lat: 19.076, lng: 72.8777 };
    expect(haversineMeters(a, b)).toBeCloseTo(haversineMeters(b, a), 6);
  });

  it("matches a known city distance (Delhi to Mumbai is about 1,150 km)", () => {
    const d = haversineMeters({ lat: 28.6139, lng: 77.209 }, { lat: 19.076, lng: 72.8777 });
    expect(d / 1000).toBeGreaterThan(1140);
    expect(d / 1000).toBeLessThan(1160);
  });

  it("measures short offsets accurately", () => {
    expect(haversineMeters(site, north(100))).toBeCloseTo(100, 0);
  });
});

describe("classifyArrival", () => {
  it("verifies at 149 m and 150 m, flags at 151 m", () => {
    expect(classifyArrival(149, 10).result).toBe("verified");
    expect(classifyArrival(ARRIVAL_RADIUS_M, 10).result).toBe("verified");
    expect(classifyArrival(151, 10)).toEqual({ result: "flagged", reasons: ["off_site"] });
  });

  it("flags poor accuracy even when the point is on site", () => {
    expect(classifyArrival(20, 2000)).toEqual({ result: "flagged", reasons: ["low_accuracy"] });
    expect(classifyArrival(20, 150).result).toBe("verified");
    expect(classifyArrival(20, 150.1).result).toBe("flagged");
  });

  it("reports both reasons together", () => {
    expect(classifyArrival(900, 400).reasons).toEqual(["off_site", "low_accuracy"]);
  });
});
