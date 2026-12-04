import { describe, expect, it, vi } from "vitest";
import { parseMapsUrl, resolveMapsLink } from "@/lib/maps-link";

describe("parseMapsUrl", () => {
  it("prefers the dropped pin over the map centre", () => {
    const url = "https://www.google.com/maps/place/Shop/@28.6000,77.1000,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x1!8m2!3d28.6139!4d77.2090";
    expect(parseMapsUrl(url)).toEqual({ lat: 28.6139, lng: 77.209, confidence: "pin" });
  });

  it("reads query coordinates", () => {
    expect(parseMapsUrl("https://maps.google.com/?q=28.6139,77.2090")).toEqual({
      lat: 28.6139,
      lng: 77.209,
      confidence: "query",
    });
    expect(parseMapsUrl("https://www.google.com/maps?q=28.6139%2C77.2090")?.confidence).toBe("query");
  });

  it("marks @lat,lng as an unconfirmed map centre", () => {
    expect(parseMapsUrl("https://www.google.com/maps/@28.6139,77.2090,15z")).toEqual({
      lat: 28.6139,
      lng: 77.209,
      confidence: "center",
    });
  });

  it("rejects out-of-range and unrelated text", () => {
    expect(parseMapsUrl("https://maps.google.com/?q=91.0,77.0")).toBeNull();
    expect(parseMapsUrl("https://maps.google.com/?q=28.0,181.0")).toBeNull();
    expect(parseMapsUrl("hello")).toBeNull();
  });
});

function redirect(location: string) {
  return new Response(null, { status: 302, headers: { location } });
}

describe("resolveMapsLink", () => {
  it("follows a short link to the pin", async () => {
    const fetchImpl = vi.fn(async () =>
      redirect("https://www.google.com/maps/place/X/data=!3d19.0760!4d72.8777"),
    );
    const point = await resolveMapsLink("https://maps.app.goo.gl/abc123", fetchImpl as unknown as typeof fetch);
    expect(point).toEqual({ lat: 19.076, lng: 72.8777, confidence: "pin" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("never fetches a host outside the allowlist", async () => {
    const fetchImpl = vi.fn();
    expect(await resolveMapsLink("https://evil.example/redirect", fetchImpl as unknown as typeof fetch)).toBeNull();
    expect(await resolveMapsLink("http://maps.app.goo.gl/abc", fetchImpl as unknown as typeof fetch)).toBeNull();
    expect(await resolveMapsLink("https://169.254.169.254/latest", fetchImpl as unknown as typeof fetch)).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("stops when a redirect leaves the allowlist", async () => {
    const fetchImpl = vi.fn(async () => redirect("http://10.0.0.5/admin"));
    const point = await resolveMapsLink("https://maps.app.goo.gl/abc", fetchImpl as unknown as typeof fetch);
    expect(point).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("caps the number of hops", async () => {
    const fetchImpl = vi.fn(async () => redirect("https://goo.gl/loop"));
    await resolveMapsLink("https://goo.gl/start", fetchImpl as unknown as typeof fetch);
    expect(fetchImpl.mock.calls.length).toBeLessThanOrEqual(5);
  });

  it("returns a centre-only link as unconfirmed", async () => {
    const point = await resolveMapsLink("https://www.google.com/maps/@28.6139,77.2090,15z");
    expect(point?.confidence).toBe("center");
  });
});
