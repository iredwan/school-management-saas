import {
  FileAssetSchema,
  type FileAsset,
  type FileKind,
} from "@sms/contracts/files";
import type { ErrorCode, FieldErrors } from "@sms/contracts/errors";
import {
  API_BASE_URL,
  ApiError,
  CSRF_COOKIE,
  CSRF_HEADER,
  readCookie,
} from "./client";

/**
 * Multipart upload with progress (P6-07). `fetch` cannot report upload
 * progress, so this single call uses XMLHttpRequest: credentials included
 * (session cookie), the double-submit CSRF header attached, and an
 * AbortSignal wired to `xhr.abort()` for the cancel state of `FileDropzone`.
 */

export class UploadAbortedError extends Error {
  constructor() {
    super("Upload cancelled.");
    this.name = "UploadAbortedError";
  }
}

export interface UploadFileOptions {
  readonly kind?: FileKind;
  readonly linkedEntityType?: string;
  readonly linkedEntityId?: string;
  readonly onProgress?: (percent: number) => void;
  readonly signal?: AbortSignal;
}

interface ErrorEnvelopeShape {
  readonly error?: {
    readonly code?: string;
    readonly message?: string;
    readonly fieldErrors?: Record<string, string>;
  };
  readonly meta?: { readonly requestId?: string };
}

export function uploadFileWithProgress(
  file: File,
  options: UploadFileOptions = {},
): Promise<FileAsset> {
  return new Promise<FileAsset>((resolve, reject) => {
    if (options.signal?.aborted === true) {
      reject(new UploadAbortedError());
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE_URL}/files`);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
    const csrf = readCookie(CSRF_COOKIE);
    if (csrf !== undefined) xhr.setRequestHeader(CSRF_HEADER, csrf);

    options.signal?.addEventListener("abort", () => xhr.abort(), {
      once: true,
    });

    xhr.upload.onprogress = (event: ProgressEvent) => {
      if (event.lengthComputable && event.total > 0) {
        options.onProgress?.(
          Math.min(100, Math.round((event.loaded / event.total) * 100)),
        );
      }
    };
    xhr.onerror = () => {
      reject(
        new ApiError("Couldn't reach the server. Try again.", {
          status: 0,
          code: "INTERNAL_ERROR",
          network: true,
        }),
      );
    };
    xhr.onabort = () => reject(new UploadAbortedError());
    xhr.onload = () => {
      let payload: unknown;
      try {
        payload = JSON.parse(xhr.responseText);
      } catch {
        payload = undefined;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        const parsed = FileAssetSchema.safeParse(
          (payload as { data?: unknown } | undefined)?.data,
        );
        if (parsed.success) {
          resolve(parsed.data);
        } else {
          reject(
            new ApiError("The server returned an unexpected response.", {
              status: xhr.status,
              code: "INTERNAL_ERROR",
            }),
          );
        }
        return;
      }
      const envelope = payload as ErrorEnvelopeShape | undefined;
      const code = envelope?.error?.code;
      reject(
        new ApiError(
          envelope?.error?.message ?? `Request failed (${xhr.status})`,
          {
            status: xhr.status,
            code: (typeof code === "string"
              ? code
              : "INTERNAL_ERROR") as ErrorCode,
            fieldErrors: envelope?.error?.fieldErrors as
              FieldErrors | undefined,
            requestId: envelope?.meta?.requestId,
          },
        ),
      );
    };

    const form = new FormData();
    form.append("kind", options.kind ?? "other");
    if (options.linkedEntityType && options.linkedEntityId) {
      form.append("linkedEntityType", options.linkedEntityType);
      form.append("linkedEntityId", options.linkedEntityId);
    }
    form.append("file", file);
    xhr.send(form);
  });
}
