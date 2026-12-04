import "server-only";
import path from "node:path";
import sharp from "sharp";

/**
 * Server-side photo pipeline. The phone sends a compressed JPEG; the server
 * validates it, applies EXIF rotation, strips metadata, and burns the watermark
 * bar using the SERVER's timestamp, so the picture, the database and the receipt
 * can never disagree and a wrong phone clock cannot change what is printed.
 */
export class PhotoError extends Error {}

const MAX_INPUT_BYTES = 8 * 1024 * 1024;
const MAX_INPUT_PIXELS = 40_000_000;
const MAX_SIDE = 1280;
const TARGET_BYTES = 150 * 1024;
const FONT_FILE = path.join(process.cwd(), "assets", "fonts", "DejaVuSans.ttf");
const ALLOWED = new Set(["jpeg", "png", "webp"]);

const escapeMarkup = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function processPhoto(input: Buffer, watermark: string): Promise<Buffer> {
  if (input.length === 0) throw new PhotoError("The photo is empty.");
  if (input.length > MAX_INPUT_BYTES) throw new PhotoError("The photo is too large (8 MB maximum).");

  let base: Buffer;
  let width: number;
  let height: number;
  try {
    const source = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" });
    const meta = await source.metadata();
    if (!meta.format || !ALLOWED.has(meta.format)) {
      throw new PhotoError("Use a JPEG, PNG or WebP photo.");
    }
    // rotate() with no argument applies the EXIF orientation, then metadata is dropped on output.
    const out = await source
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .toBuffer({ resolveWithObject: true });
    base = out.data;
    width = out.info.width;
    height = out.info.height;
  } catch (err) {
    if (err instanceof PhotoError) throw err;
    throw new PhotoError("That file could not be read as a photo.");
  }

  const pad = Math.max(8, Math.round(width * 0.012));
  const barH = Math.max(30, Math.round(width * 0.05));

  const bar = await sharp({
    create: { width, height: barH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.68 } },
  })
    .png()
    .toBuffer();

  // Width and height together make sharp/Pango fit the text into the box.
  const text = await sharp({
    text: {
      text: `<span foreground="white">${escapeMarkup(watermark)}</span>`,
      font: "DejaVu Sans",
      fontfile: FONT_FILE,
      width: width - pad * 2,
      height: barH - Math.round(pad * 0.8),
      rgba: true,
      align: "left",
    },
  })
    .png()
    .toBuffer();

  const top = height - barH;
  const composed = await sharp(base)
    .composite([
      { input: bar, top, left: 0 },
      { input: text, top: top + Math.round(pad * 0.4), left: pad },
    ])
    .toBuffer();

  // Lower quality stepwise until the file is near the 150 KB target.
  let quality = 82;
  let jpeg = await sharp(composed).jpeg({ quality, mozjpeg: true }).toBuffer();
  while (jpeg.length > TARGET_BYTES && quality > 46) {
    quality -= 6;
    jpeg = await sharp(composed).jpeg({ quality, mozjpeg: true }).toBuffer();
  }
  return jpeg;
}

export function watermarkText(parts: {
  engineer: string;
  when: Date;
  lat: number;
  lng: number;
}): string {
  const when = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(parts.when);
  return `Comptech | ${parts.engineer} | ${when} IST | ${parts.lat.toFixed(6)}, ${parts.lng.toFixed(6)}`;
}
