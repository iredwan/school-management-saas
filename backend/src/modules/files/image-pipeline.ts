import {
  FILE_VARIANT_LABELS,
  IMAGE_MAX_DIMENSION,
  type FileVariantLabel,
} from "@sms/contracts";
import sharp from "sharp";
import type { Metadata, Sharp } from "sharp";

/**
 * Image pipeline (P6-04, TRD §3.5 file handling, S-10).
 * - `sharp` decode with a hard pixel limit (`limitInputPixels`) so a
 *   decompression bomb cannot exhaust memory
 * - auto-orient (`.rotate()`) which also drops the orientation tag
 * - metadata (EXIF/GPS/IPTC/XMP) is stripped: sharp writes no metadata unless
 *   `withMetadata()` is called, and this module never calls it
 * - resized to a bounded longest side, encoded WebP with a JPEG fallback
 * - three image variants (96 / 256 / 512) for photos
 */

export class ImageProcessingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageProcessingError";
  }
}

export interface ImageMetadata {
  readonly width: number;
  readonly height: number;
  readonly format: string | undefined;
}

export interface ProcessedImageData {
  readonly data: Buffer;
  readonly mimeType: "image/webp" | "image/jpeg";
  readonly width: number;
  readonly height: number;
}

export interface ProcessedVariant extends ProcessedImageData {
  readonly label: FileVariantLabel;
}

export interface ProcessedImage {
  readonly main: ProcessedImageData;
  readonly variants: readonly ProcessedVariant[];
}

export interface ImagePipelineOptions {
  /** Hard cap on decoded pixels (`UPLOAD_MAX_PIXELS`). */
  readonly maxPixels: number;
  /** Longest side of the stored image (`IMAGE_MAX_DIMENSION`). */
  readonly maxDimension?: number;
}

/** Reads and validates image dimensions before any expensive decode. */
export async function readImageMetadata(
  input: Buffer,
  maxPixels: number,
): Promise<ImageMetadata> {
  let metadata: Metadata;
  try {
    metadata = await sharp(input, { limitInputPixels: maxPixels }).metadata();
  } catch {
    throw new ImageProcessingError("The image could not be read.");
  }
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (width <= 0 || height <= 0) {
    throw new ImageProcessingError("The image could not be read.");
  }
  if (width * height > maxPixels) {
    throw new ImageProcessingError("The image has too many pixels.");
  }
  return { width, height, format: metadata.format };
}

function resized(input: Buffer, maxPixels: number, edge: number): Sharp {
  return sharp(input, { limitInputPixels: maxPixels, animated: false })
    .rotate()
    .resize({
      width: edge,
      height: edge,
      fit: "inside",
      withoutEnlargement: true,
    });
}

async function encode(
  pipeline: Sharp,
  format: "webp" | "jpeg",
): Promise<ProcessedImageData> {
  const { data, info } =
    format === "webp"
      ? await pipeline
          .webp({ quality: 82 })
          .toBuffer({ resolveWithObject: true })
      : await pipeline
          .jpeg({ quality: 85, mozjpeg: true })
          .toBuffer({ resolveWithObject: true });
  return {
    data,
    mimeType: format === "webp" ? "image/webp" : "image/jpeg",
    width: info.width,
    height: info.height,
  };
}

/** Encodes the main image as WebP, falling back to JPEG if WebP fails. */
async function encodeMain(
  input: Buffer,
  maxPixels: number,
  maxDimension: number,
): Promise<ProcessedImageData> {
  try {
    return await encode(resized(input, maxPixels, maxDimension), "webp");
  } catch {
    try {
      return await encode(resized(input, maxPixels, maxDimension), "jpeg");
    } catch {
      throw new ImageProcessingError("The image could not be processed.");
    }
  }
}

/**
 * Runs the full P6-04 pipeline. Throws `ImageProcessingError` for corrupt or
 * oversized inputs (mapped to 422 by the upload service).
 */
export async function processImage(
  input: Buffer,
  options: ImagePipelineOptions,
): Promise<ProcessedImage> {
  const maxDimension = options.maxDimension ?? IMAGE_MAX_DIMENSION;
  await readImageMetadata(input, options.maxPixels);

  const main = await encodeMain(input, options.maxPixels, maxDimension);
  const variants: ProcessedVariant[] = [];
  for (const label of FILE_VARIANT_LABELS) {
    const edge = Number(label);
    try {
      const encoded = await encode(
        resized(input, options.maxPixels, edge),
        "webp",
      );
      variants.push({ label, ...encoded });
    } catch {
      // A size variant that cannot be encoded simply is not generated; the
      // main image is already valid.
    }
  }
  return { main, variants };
}
