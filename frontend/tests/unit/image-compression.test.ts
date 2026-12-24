import { describe, expect, it, vi } from "vitest";

const { imageCompressionMock } = vi.hoisted(() => ({
  imageCompressionMock: vi.fn(
    async (file: File, options?: Record<string, unknown>): Promise<Blob> =>
      new Blob(["compressed"], {
        type: String(options?.fileType ?? file.type),
      }),
  ),
}));

vi.mock("browser-image-compression", () => ({
  default: imageCompressionMock,
}));

import {
  compressImageFile,
  IMAGE_COMPRESSION_VENDOR_PATH,
  imageCompressionLibUrl,
} from "@/components/ui/file-dropzone";

/**
 * P6-07 follow-up: compression runs in the library's web worker and imports
 * its script from our self-hosted same-origin copy — never a CDN.
 */

describe("P6-07: compression worker uses the self-hosted script", () => {
  it("builds an absolute same-origin libURL for the vendor script", () => {
    expect(IMAGE_COMPRESSION_VENDOR_PATH).toBe(
      "/vendor/browser-image-compression.js",
    );
    const url = imageCompressionLibUrl();
    expect(url.startsWith("http")).toBe(true);
    expect(url).toBe(
      new URL(IMAGE_COMPRESSION_VENDOR_PATH, window.location.origin).href,
    );
    expect(new URL(url).origin).toBe(window.location.origin);
  });

  it("calls the library with useWebWorker: true and the same-origin libURL", async () => {
    imageCompressionMock.mockClear();
    const file = new File(["raw"], "photo.png", { type: "image/png" });
    const result = await compressImageFile(file);

    expect(imageCompressionMock).toHaveBeenCalledTimes(1);
    const [passedFile, options] = imageCompressionMock.mock.calls[0] ?? [];
    expect(passedFile).toBe(file);
    expect(options).toMatchObject({
      useWebWorker: true,
      libURL: imageCompressionLibUrl(),
      fileType: "image/png",
      maxSizeMB: 2,
    });
    expect(String(options?.libURL)).not.toMatch(
      /^https?:\/\/(?!localhost|127\.0\.0\.1)/,
    );
    // The library resolves to a Blob; the component wraps it back into a File
    // that keeps the user's file name.
    expect(result).toBeInstanceOf(File);
    expect(result.name).toBe("photo.png");
    expect(result.type).toBe("image/png");
  });

  it("falls back to JPEG output for a non-image input type", async () => {
    imageCompressionMock.mockClear();
    const file = new File(["raw"], "scan.bin", {
      type: "application/octet-stream",
    });
    await compressImageFile(file);
    expect(imageCompressionMock.mock.calls[0]?.[1]).toMatchObject({
      fileType: "image/jpeg",
    });
  });
});
