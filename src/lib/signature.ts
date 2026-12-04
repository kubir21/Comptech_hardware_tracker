import "server-only";
import sharp from "sharp";

/**
 * Validates and normalises a customer signature drawn on the engineer's phone.
 * The browser sends a transparent PNG of black strokes; the server rejects
 * anything that is not a real PNG, is oversized, or has too little ink to be a
 * signature (an accidental tap or an empty canvas), then flattens it onto white
 * so receipts render it the same everywhere.
 */
export class SignatureError extends Error {}

const MAX_BYTES = 1024 * 1024;
const MAX_INPUT_PIXELS = 4_000_000;
const OUTPUT_WIDTH = 800;
const INK_LUMINANCE = 160;
const MIN_INK_PIXELS = 200;
const MIN_SPAN_RATIO = 0.15;

export async function processSignature(input: Buffer): Promise<Buffer> {
  if (input.length === 0) throw new SignatureError("The signature is empty.");
  if (input.length > MAX_BYTES) throw new SignatureError("The signature image is too large.");

  try {
    const source = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" });
    const meta = await source.metadata();
    if (meta.format !== "png") throw new SignatureError("The signature must be a PNG image.");
    if (!meta.width || !meta.height || meta.width < 100 || meta.height < 50) {
      throw new SignatureError("The signature area is too small.");
    }

    const { data, info } = await source
      .flatten({ background: "#ffffff" })
      .resize({ width: OUTPUT_WIDTH, fit: "inside", withoutEnlargement: true })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    let ink = 0;
    let minX = info.width;
    let maxX = -1;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        if (data[y * info.width + x] < INK_LUMINANCE) {
          ink++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }
    // Enough dark pixels, spread across a meaningful part of the width: rejects blank canvases and single dots.
    if (ink < MIN_INK_PIXELS || maxX - minX < info.width * MIN_SPAN_RATIO) {
      throw new SignatureError("Please sign in the box before continuing.");
    }

    return await sharp(data, { raw: { width: info.width, height: info.height, channels: 1 } })
      .png({ compressionLevel: 9, palette: true })
      .toBuffer();
  } catch (err) {
    if (err instanceof SignatureError) throw err;
    throw new SignatureError("That file could not be read as a signature image.");
  }
}
