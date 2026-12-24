import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { IMAGE_MAX_DIMENSION } from "@sms/contracts";
import {
  ImageProcessingError,
  processImage,
  readImageMetadata,
} from "./image-pipeline.js";

/**
 * P6-04 tests: orient, strip EXIF/GPS, resize, WebP/JPEG and variants
 * (TRD §3.5 file handling, S-10).
 */

const MAX_PIXELS = 25_000_000;

async function makeJpegWithExif(
  width: number,
  height: number,
  orientation?: number,
): Promise<Buffer> {
  const base = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 200, g: 60, b: 30 },
    },
  }).jpeg();
  const withExif = base.withExif({
    IFD0: { Make: "TestCam", Model: "SharpBomb" },
  });
  const pipeline =
    orientation === undefined
      ? withExif
      : withExif.withMetadata({ orientation: orientation as 1 | 6 });
  return pipeline.toBuffer();
}

describe("P6-04: image metadata and pixel limits", () => {
  it("reads dimensions and rejects corrupt bytes", async () => {
    const jpeg = await makeJpegWithExif(120, 80);
    const meta = await readImageMetadata(jpeg, MAX_PIXELS);
    expect(meta.width).toBe(120);
    expect(meta.height).toBe(80);

    await expect(
      readImageMetadata(Buffer.from("not an image"), MAX_PIXELS),
    ).rejects.toBeInstanceOf(ImageProcessingError);
  });

  it("rejects an image above the pixel limit (decompression-bomb guard)", async () => {
    const jpeg = await makeJpegWithExif(300, 200);
    await expect(readImageMetadata(jpeg, 1000)).rejects.toBeInstanceOf(
      ImageProcessingError,
    );
    await expect(
      processImage(jpeg, { maxPixels: 1000 }),
    ).rejects.toBeInstanceOf(ImageProcessingError);
  });
});

describe("P6-04: pipeline output", () => {
  it("strips EXIF/GPS metadata and encodes WebP", async () => {
    const jpeg = await makeJpegWithExif(640, 480);
    const source = await sharp(jpeg).metadata();
    expect(source.exif).toBeDefined();

    const result = await processImage(jpeg, { maxPixels: MAX_PIXELS });
    expect(result.main.mimeType).toBe("image/webp");
    const out = await sharp(result.main.data).metadata();
    expect(out.format).toBe("webp");
    expect(out.exif).toBeUndefined();
    expect(out.icc).toBeUndefined();
    expect(out.width).toBe(640);
    expect(out.height).toBe(480);
  });

  it("auto-orients according to EXIF orientation and bounds dimensions", async () => {
    // orientation 6 (rotated 90°): the stored 1200x600 becomes 600x1200.
    const rotated = await makeJpegWithExif(1200, 600, 6);
    const result = await processImage(rotated, { maxPixels: MAX_PIXELS });
    expect(result.main.width).toBe(600);
    expect(result.main.height).toBe(1200);

    const wide = await makeJpegWithExif(3000, 1000);
    const bounded = await processImage(wide, { maxPixels: MAX_PIXELS });
    expect(bounded.main.width).toBe(IMAGE_MAX_DIMENSION);
    expect(bounded.main.height).toBeLessThanOrEqual(IMAGE_MAX_DIMENSION);
    expect(bounded.main.width).toBeLessThanOrEqual(IMAGE_MAX_DIMENSION);
    const meta = await sharp(bounded.main.data).metadata();
    expect(meta.exif).toBeUndefined();
  });

  it("generates 96/256/512 variants with bounded dimensions", async () => {
    const jpeg = await makeJpegWithExif(1024, 768);
    const result = await processImage(jpeg, { maxPixels: MAX_PIXELS });
    expect(result.variants.map((variant) => variant.label)).toEqual([
      "96",
      "256",
      "512",
    ]);
    for (const variant of result.variants) {
      expect(variant.mimeType).toBe("image/webp");
      const edge = Number(variant.label);
      expect(Math.max(variant.width, variant.height)).toBeLessThanOrEqual(edge);
      const meta = await sharp(variant.data).metadata();
      expect(meta.exif).toBeUndefined();
    }
    const v512 = result.variants.find((variant) => variant.label === "512");
    expect(v512?.width).toBe(512);
    expect(v512?.height).toBe(384);
  });

  it("never enlarges a small image", async () => {
    const small = await makeJpegWithExif(40, 30);
    const result = await processImage(small, { maxPixels: MAX_PIXELS });
    expect(result.main.width).toBe(40);
    expect(result.main.height).toBe(30);
    for (const variant of result.variants) {
      expect(variant.width).toBe(40);
      expect(variant.height).toBe(30);
    }
  });
});
