import * as React from "react";
import { NextIntlClientProvider } from "next-intl";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { FileAsset } from "@sms/contracts/files";
import en from "@/i18n/messages/en.json";
import {
  FileDropzone,
  formatBytes,
  type FileDropzoneProps,
} from "@/components/ui/file-dropzone";
import { ApiError } from "@/lib/api/client";
import { UploadAbortedError, type UploadFileOptions } from "@/lib/api/upload";

/** P6-07: component tests for every state of the AppFlow §6 state machine. */

function makeAsset(overrides: Partial<FileAsset> = {}): FileAsset {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    kind: "other",
    status: "ready",
    mimeType: "image/webp",
    originalName: "photo.png",
    bytes: "1234",
    width: 100,
    height: 80,
    linkedEntityType: null,
    linkedEntityId: null,
    createdAt: new Date().toISOString(),
    variants: [],
    ...overrides,
  };
}

function renderDropzone(props: Partial<FileDropzoneProps> = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      <FileDropzone compress={async (file) => file} {...props} />
    </NextIntlClientProvider>,
  );
}

function pngFile(name = "photo.png", bytes = 64): File {
  return new File([new Uint8Array(bytes)], name, { type: "image/png" });
}

function dropzoneState(): string | null {
  return screen.getByTestId("file-dropzone").getAttribute("data-state");
}

function inputElement(): HTMLInputElement {
  return screen.getByTestId("file-dropzone-input") as HTMLInputElement;
}

async function chooseFile(file: File): Promise<void> {
  await act(async () => {
    fireEvent.change(inputElement(), { target: { files: [file] } });
  });
}

describe("P6-07 FileDropzone: idle, drag-over and rejections", () => {
  it("starts idle with an accessible picker and hint", () => {
    renderDropzone();
    expect(dropzoneState()).toBe("idle");
    expect(screen.getByRole("button", { name: "Choose file" })).toBeTruthy();
    expect(screen.getByText(/JPEG, PNG, WebP or PDF/)).toBeTruthy();
    expect(inputElement().getAttribute("aria-label")).toBe("Choose file");
  });

  it("enters drag-over on drag and returns to idle on leave", () => {
    renderDropzone();
    const zone = screen.getByTestId("file-dropzone-zone");
    fireEvent.dragOver(zone);
    expect(dropzoneState()).toBe("drag-over");
    expect(screen.getByText("Drop the file to upload")).toBeTruthy();
    fireEvent.dragLeave(zone);
    expect(dropzoneState()).toBe("idle");
  });

  it("shows validating right after a file is chosen", async () => {
    renderDropzone({ upload: vi.fn(() => new Promise<FileAsset>(() => {})) });
    await chooseFile(pngFile());
    expect(dropzoneState()).toBe("validating");
  });

  it("rejects a wrong file type without calling upload", async () => {
    const upload = vi.fn();
    renderDropzone({ upload });
    await chooseFile(new File(["hello"], "notes.txt", { type: "text/plain" }));
    await waitFor(() => expect(dropzoneState()).toBe("rejected"));
    expect(screen.getByRole("alert").textContent).toContain(
      "This file type is not supported",
    );
    expect(upload).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Choose another file" }),
    ).toBeTruthy();
  });

  it("rejects a file above the size limit", async () => {
    const upload = vi.fn();
    renderDropzone({ upload, maxBytes: 10 });
    await chooseFile(pngFile("big.png", 100));
    await waitFor(() => expect(dropzoneState()).toBe("rejected"));
    expect(screen.getByRole("alert").textContent).toContain(
      "The file is larger than 10 B.",
    );
    expect(upload).not.toHaveBeenCalled();
  });
});

describe("P6-07 FileDropzone: compressing → uploading → processing → ready", () => {
  it("runs the full happy path with progress and processing states", async () => {
    let progress: ((percent: number) => void) | undefined;
    let resolveUpload: ((asset: FileAsset) => void) | undefined;
    let resolveCompress: ((file: File) => void) | undefined;
    const upload = vi.fn(
      (_file: File, options: UploadFileOptions) =>
        new Promise<FileAsset>((resolve) => {
          progress = options.onProgress;
          resolveUpload = resolve;
        }),
    );
    const compress = vi.fn(
      () =>
        new Promise<File>((resolve) => {
          resolveCompress = resolve;
        }),
    );
    const onReady = vi.fn();
    renderDropzone({ upload, compress, onReady });

    const file = pngFile();
    await chooseFile(file);
    await waitFor(() => expect(dropzoneState()).toBe("compressing"));
    expect(compress).toHaveBeenCalledWith(file);

    await act(async () => {
      resolveCompress?.(file);
    });
    await waitFor(() => expect(dropzoneState()).toBe("uploading"));
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
      "0",
    );

    await act(async () => {
      progress?.(40);
    });
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
      "40",
    );
    expect(screen.getByText("Uploading… 40%")).toBeTruthy();

    await act(async () => {
      progress?.(100);
    });
    expect(dropzoneState()).toBe("processing");
    expect(screen.getAllByText("Processing…").length).toBeGreaterThan(0);

    await act(async () => {
      resolveUpload?.(makeAsset());
    });
    await waitFor(() => expect(dropzoneState()).toBe("ready"));
    expect(screen.getByText("photo.png")).toBeTruthy();
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it("still uploads the original when client-side compression fails", async () => {
    const original = pngFile("broken-compress.png");
    let uploadedArg: File | undefined;
    const upload = vi.fn(async (file: File) => {
      uploadedArg = file;
      return makeAsset({ originalName: "broken-compress.png" });
    });
    const compress = vi.fn(async () => {
      throw new Error("canvas unavailable");
    });
    renderDropzone({ upload, compress });
    await chooseFile(original);
    await waitFor(() => expect(dropzoneState()).toBe("ready"));
    expect(upload).toHaveBeenCalledTimes(1);
    expect(uploadedArg).toBe(original);
  });
});

describe("P6-07 FileDropzone: failed, rejected, cancel and retry", () => {
  it("shows failed on a network error and succeeds on Retry", async () => {
    const upload = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError("Couldn't reach the server. Try again.", {
          status: 0,
          code: "INTERNAL_ERROR",
          network: true,
        }),
      )
      .mockResolvedValueOnce(makeAsset());
    renderDropzone({ upload });
    await chooseFile(pngFile());
    await waitFor(() => expect(dropzoneState()).toBe("failed"));
    expect(screen.getByRole("alert").textContent).toContain(
      "Couldn't reach the server",
    );

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(dropzoneState()).toBe("ready"));
    expect(upload).toHaveBeenCalledTimes(2);
  });

  it("shows rejected when the server refuses the file (415)", async () => {
    const upload = vi.fn().mockRejectedValue(
      new ApiError("This file type is not supported.", {
        status: 415,
        code: "UNSUPPORTED_MEDIA_TYPE",
      }),
    );
    renderDropzone({ upload });
    await chooseFile(pngFile());
    await waitFor(() => expect(dropzoneState()).toBe("rejected"));
    expect(screen.getByRole("alert").textContent).toContain(
      "This file type is not supported",
    );
  });

  it("cancels an upload and returns to idle", async () => {
    let aborted = false;
    const upload = vi.fn(
      (_file: File, options: UploadFileOptions) =>
        new Promise<FileAsset>((_resolve, reject) => {
          options.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new UploadAbortedError());
          });
        }),
    );
    renderDropzone({ upload, compress: async (file) => file });
    await chooseFile(pngFile());
    await waitFor(() => expect(dropzoneState()).toBe("uploading"));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(dropzoneState()).toBe("idle"));
    expect(aborted).toBe(true);
  });
});

describe("P6-07 FileDropzone: ready → remove and accessibility", () => {
  it("asks for confirmation before removing and calls onRemove", async () => {
    const onRemove = vi.fn(async () => undefined);
    const upload = vi.fn(async () => makeAsset());
    renderDropzone({ upload, onRemove });
    await chooseFile(pngFile());
    await waitFor(() => expect(dropzoneState()).toBe("ready"));

    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByText("Remove this file?")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Keep file" }));
    expect(onRemove).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Remove" }));
    await userEvent.click(
      screen.getAllByRole("button", { name: "Remove" }).at(-1) as HTMLElement,
    );
    await waitFor(() => expect(dropzoneState()).toBe("idle"));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("announces state changes through a polite live region", async () => {
    const upload = vi.fn(async () => makeAsset());
    renderDropzone({ upload });
    await chooseFile(pngFile());
    await waitFor(() => expect(dropzoneState()).toBe("ready"));
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe("Upload complete");
  });

  it("formats byte sizes", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
  });
});
