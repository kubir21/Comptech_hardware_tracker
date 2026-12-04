import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { PhotoError, processPhoto, watermarkText } from "@/lib/photo";

// A smooth gradient with mild noise: realistic enough to compress like a photo.
async function sample(width: number, height: number, opts: { orientation?: number; format?: "jpeg" | "png" } = {}) {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      raw[i] = (x * 255) / width;
      raw[i + 1] = (y * 255) / height;
      raw[i + 2] = 120 + ((x * y) % 17);
    }
  }
  let img = sharp(raw, { raw: { width, height, channels: 3 } });
  if (opts.orientation) img = img.withMetadata({ orientation: opts.orientation });
  return opts.format === "png" ? img.png().toBuffer() : img.jpeg({ quality: 95 }).toBuffer();
}

const MARK = "Comptech | Dev Asha | 30 Nov 2026, 18:41:07 IST | 28.549400, 77.251900";

describe("processPhoto", () => {
  // The first render initialises fonts (about 1.3 s locally, more on a cold CI box).
  beforeAll(async () => {
    await processPhoto(await sample(100, 100), MARK);
  }, 60_000);

  it("returns a metadata-free JPEG within the size limits and keeps the watermark bar", async () => {
    const out = await processPhoto(await sample(3000, 2000, { orientation: 6 }), MARK);
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.exif).toBeUndefined();
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(1280);
    // Orientation 6 turns a landscape source into portrait.
    expect(meta.height!).toBeGreaterThan(meta.width!);
    expect(out.length).toBeLessThan(220 * 1024);

    // The bottom bar is dark and the text inside it is light, so a watermark really is drawn.
    const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
    const barTop = Math.round(info.height - Math.max(30, info.width * 0.05)) + 2;
    let bright = 0;
    let dark = 0;
    for (let y = barTop; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        const v = data[(y * info.width + x) * info.channels];
        if (v > 200) bright++;
        else if (v < 80) dark++;
      }
    }
    expect(dark).toBeGreaterThan(bright);
    expect(bright).toBeGreaterThan(50);
  });

  it("accepts PNG and does not upscale small images", async () => {
    const out = await processPhoto(await sample(400, 300, { format: "png" }), MARK);
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(400);
  });

  it("escapes markup characters in the watermark text", async () => {
    await expect(processPhoto(await sample(600, 400), "A & B <tag> | 1, 2")).resolves.toBeInstanceOf(Buffer);
  });

  it("rejects empty, non-image, oversized and unsupported input", async () => {
    await expect(processPhoto(Buffer.alloc(0), MARK)).rejects.toBeInstanceOf(PhotoError);
    await expect(processPhoto(Buffer.from("not an image at all"), MARK)).rejects.toBeInstanceOf(PhotoError);
    await expect(processPhoto(Buffer.alloc(9 * 1024 * 1024, 1), MARK)).rejects.toThrow(/too large/);
    const gif = await sharp(await sample(50, 50)).gif().toBuffer();
    await expect(processPhoto(gif, MARK)).rejects.toThrow(/JPEG, PNG or WebP/);
  });

  it("rejects a decompression bomb by pixel count", async () => {
    const huge = await sharp({ create: { width: 9000, height: 6000, channels: 3, background: "#888" } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(huge.length).toBeLessThan(8 * 1024 * 1024);
    await expect(processPhoto(huge, MARK)).rejects.toBeInstanceOf(PhotoError);
  });

  it("writes a sample for visual inspection when asked", async () => {
    if (!process.env.WRITE_PHOTO_SAMPLE) return;
    await writeFile(process.env.WRITE_PHOTO_SAMPLE, await processPhoto(await sample(1600, 1200), MARK));
  });
});

describe("watermarkText", () => {
  it("formats server time in IST with six decimal coordinates", () => {
    const text = watermarkText({
      engineer: "Dev Asha",
      when: new Date("2026-11-30T13:11:07Z"),
      lat: 28.5494,
      lng: 77.2519,
    });
    expect(text).toBe("Comptech | Dev Asha | 30 Nov 2026, 18:41:07 IST | 28.549400, 77.251900");
  });
});
