import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { SignatureError, processSignature } from "@/lib/signature";

type Bg = string | { r: number; g: number; b: number; alpha: number };
const blank = (w = 600, h = 200, bg: Bg = { r: 0, g: 0, b: 0, alpha: 0 }) =>
  sharp({ create: { width: w, height: h, channels: 4, background: bg } });

async function withSvg(shape: string, w = 600, h = 200) {
  const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">${shape}</svg>`;
  return blank(w, h).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
}

const SCRIBBLE =
  '<path d="M20 150 C 100 20, 160 180, 260 60 S 420 170, 560 40" stroke="black" stroke-width="5" fill="none" stroke-linecap="round"/>';

describe("processSignature", () => {
  it("accepts a real signature and returns a white-background PNG", async () => {
    const out = await processSignature(await withSvg(SCRIBBLE));
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(600);
    // Corner is background and must be white, not transparent or black.
    const { data } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(240);
  });

  it("shrinks wide canvases to 800 px", async () => {
    const wide = await withSvg(
      '<path d="M40 300 C 300 20, 600 500, 1500 60" stroke="black" stroke-width="12" fill="none"/>',
      1600,
      400,
    );
    expect((await sharp(await processSignature(wide)).metadata()).width).toBe(800);
  });

  it.each([
    ["an empty transparent canvas", () => blank().png().toBuffer()],
    ["an all-white canvas", () => blank(600, 200, "#ffffff").png().toBuffer()],
    ["a single dot", () => withSvg('<circle cx="300" cy="100" r="6" fill="black"/>')],
    ["a short tick mark", () => withSvg('<path d="M20 20 L 60 40" stroke="black" stroke-width="6"/>')],
  ])("rejects %s", async (_label, make) => {
    await expect(processSignature(await make())).rejects.toThrow(/sign in the box/);
  });

  it("rejects non-PNG, corrupt, tiny, empty and oversized input", async () => {
    const jpeg = await blank(600, 200, "#fff").jpeg().toBuffer();
    await expect(processSignature(jpeg)).rejects.toThrow(/PNG/);
    await expect(processSignature(Buffer.from("nope"))).rejects.toBeInstanceOf(SignatureError);
    await expect(processSignature(Buffer.alloc(0))).rejects.toBeInstanceOf(SignatureError);
    await expect(processSignature(Buffer.alloc(1024 * 1024 + 1, 1))).rejects.toThrow(/too large/);
    await expect(processSignature(await blank(40, 20, "#000").png().toBuffer())).rejects.toThrow(/too small/);
  });

  it("rejects a decompression bomb by pixel count", async () => {
    const bomb = await sharp({ create: { width: 3000, height: 3000, channels: 3, background: "#fff" } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    await expect(processSignature(bomb)).rejects.toBeInstanceOf(SignatureError);
  });
});
