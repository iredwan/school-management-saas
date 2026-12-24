"use client";

import * as React from "react";
import imageCompression from "browser-image-compression";
import { useTranslations } from "next-intl";
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Loader2,
  RotateCcw,
  Upload,
  X,
} from "lucide-react";
import {
  ALLOWED_UPLOAD_MIME_TYPES,
  IMAGE_MAX_DIMENSION,
  type FileAsset,
  type FileKind,
} from "@sms/contracts/files";
import { ApiError } from "@/lib/api/client";
import {
  uploadFileWithProgress,
  UploadAbortedError,
  type UploadFileOptions,
} from "@/lib/api/upload";
import { cn } from "@/lib/utils";
import { Button } from "./button";

/**
 * FileDropzone (P6-07, AppFlow §6 state machine, UI Spec §6).
 * idle → validating → (compressing) → uploading → processing → ready
 * with rejected / failed / cancelled branches. Accessible: keyboard-operable
 * picker, live-region announcements, progressbar role, error text bound to
 * the control.
 */
export type FileDropzoneState =
  | "idle"
  | "drag-over"
  | "validating"
  | "compressing"
  | "uploading"
  | "processing"
  | "ready"
  | "rejected"
  | "failed";

export const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;

const IMAGE_MIME_TYPES: readonly string[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
];

export interface FileDropzoneProps {
  /** Document kind sent to `POST /files` (default `other`). */
  kind?: FileKind;
  /** Allowed MIME types (defaults to the server allowlist). */
  accept?: readonly string[];
  maxBytes?: number;
  /** Injectable upload for tests (default: XHR multipart upload). */
  upload?: (file: File, options: UploadFileOptions) => Promise<FileAsset>;
  /** Injectable client-side compressor for tests. */
  compress?: (file: File) => Promise<File>;
  onReady?: (asset: FileAsset) => void;
  /** Called when the user confirms removing a ready file. */
  onRemove?: (asset: FileAsset) => Promise<void> | void;
  className?: string;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`;
}

/**
 * Same-origin path of the self-hosted compression script. The file is copied
 * from node_modules at build time (`scripts/copy-image-compression.mjs`), so
 * it always matches the installed package version — no CDN request.
 */
export const IMAGE_COMPRESSION_VENDOR_PATH =
  "/vendor/browser-image-compression.js";

/** Absolute same-origin URL passed to the library's worker as `libURL`. */
export function imageCompressionLibUrl(): string {
  return new URL(IMAGE_COMPRESSION_VENDOR_PATH, window.location.origin).href;
}

/** Client-side image compression (AppFlow §6 "Compressing"). */
export async function compressImageFile(file: File): Promise<File> {
  const outputType = IMAGE_MIME_TYPES.includes(file.type)
    ? file.type
    : "image/jpeg";
  const compressed = await imageCompression(file, {
    maxSizeMB: 2,
    maxWidthOrHeight: IMAGE_MAX_DIMENSION,
    // Compression runs in the library's web worker; it imports its script from
    // `libURL` — our same-origin copy (never a public CDN).
    useWebWorker: true,
    libURL: imageCompressionLibUrl(),
    fileType: outputType,
    initialQuality: 0.82,
  });
  // browser-image-compression resolves to a Blob (its .name is a plain
  // property, not a File name), and FormData would send "blob" — wrap it back
  // into a real File with the user's file name.
  return new File([compressed], file.name, {
    type: compressed.type || file.type,
    lastModified: file.lastModified,
  });
}

function sleep(tick: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, tick));
}

export function FileDropzone({
  kind = "other",
  accept = ALLOWED_UPLOAD_MIME_TYPES,
  maxBytes = DEFAULT_MAX_BYTES,
  upload = uploadFileWithProgress,
  compress = compressImageFile,
  onReady,
  onRemove,
  className,
}: FileDropzoneProps) {
  const t = useTranslations();
  const [state, setState] = React.useState<FileDropzoneState>("idle");
  const [progress, setProgress] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const [asset, setAsset] = React.useState<FileAsset | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [confirmingRemove, setConfirmingRemove] = React.useState(false);
  const [announcement, setAnnouncement] = React.useState("");

  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const attemptRef = React.useRef(0);
  const abortRef = React.useRef<AbortController | null>(null);
  const lastFileRef = React.useRef<File | null>(null);

  React.useEffect(() => {
    return () => {
      if (previewUrl !== null) URL.revokeObjectURL?.(previewUrl);
    };
  }, [previewUrl]);

  const announce = React.useCallback((message: string) => {
    setAnnouncement(message);
  }, []);

  const startUpload = React.useCallback(
    async (file: File, attempt: number) => {
      setState("uploading");
      setProgress(0);
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const uploaded = await upload(file, {
          kind,
          onProgress: (percent) => {
            if (attemptRef.current !== attempt) return;
            setProgress(percent);
            // Bytes sent (progress 100%): the server is processing (AppFlow §6).
            if (percent >= 100) {
              setState((current) =>
                current === "uploading" ? "processing" : current,
              );
              announce(t("files.dropzone.states.processing"));
            }
          },
          signal: controller.signal,
        });
        if (attemptRef.current !== attempt) return;
        setProgress(100);
        if (uploaded.status === "ready") {
          setState("processing");
          announce(t("files.dropzone.states.processing"));
          await sleep(0);
          if (attemptRef.current !== attempt) return;
          setAsset(uploaded);
          setState("ready");
          announce(t("files.dropzone.states.ready"));
          onReady?.(uploaded);
        } else if (uploaded.status === "rejected") {
          setState("rejected");
          setError(t("files.dropzone.errors.server"));
          announce(t("files.dropzone.states.rejected"));
        } else {
          setState("failed");
          setError(t("files.dropzone.errors.server"));
          announce(t("files.dropzone.states.failed"));
        }
      } catch (caught) {
        if (
          caught instanceof UploadAbortedError ||
          attemptRef.current !== attempt
        ) {
          setState("idle");
          setProgress(0);
          return;
        }
        if (
          caught instanceof ApiError &&
          (caught.status === 413 ||
            caught.status === 415 ||
            caught.status === 422)
        ) {
          setState("rejected");
          setError(
            caught.status === 413
              ? t("files.dropzone.errors.size", { size: formatBytes(maxBytes) })
              : caught.status === 415
                ? t("files.dropzone.errors.type")
                : caught.message,
          );
          announce(t("files.dropzone.states.rejected"));
          return;
        }
        setState("failed");
        setError(t("files.dropzone.errors.network"));
        announce(t("files.dropzone.states.failed"));
      }
    },
    [announce, kind, maxBytes, onReady, t, upload],
  );

  const handleFile = React.useCallback(
    async (file: File) => {
      attemptRef.current += 1;
      const attempt = attemptRef.current;
      abortRef.current?.abort();
      abortRef.current = null;
      setError(null);
      setProgress(0);
      setConfirmingRemove(false);
      setState("validating");
      announce(t("files.dropzone.states.validating"));
      await sleep(0);

      if (!accept.includes(file.type)) {
        setState("rejected");
        setError(t("files.dropzone.errors.type"));
        announce(t("files.dropzone.states.rejected"));
        return;
      }
      if (file.size > maxBytes) {
        setState("rejected");
        setError(
          t("files.dropzone.errors.size", { size: formatBytes(maxBytes) }),
        );
        announce(t("files.dropzone.states.rejected"));
        return;
      }
      lastFileRef.current = file;

      let toUpload = file;
      if (IMAGE_MIME_TYPES.includes(file.type)) {
        setState("compressing");
        announce(t("files.dropzone.states.compressing"));
        try {
          const compressed = await compress(file);
          if (attemptRef.current !== attempt) return;
          toUpload = compressed;
        } catch {
          // Compression failed: send the original; the server decides.
          toUpload = file;
        }
        if (typeof URL.createObjectURL === "function") {
          try {
            setPreviewUrl(URL.createObjectURL(toUpload));
          } catch {
            // Preview is optional.
          }
        }
      }
      await startUpload(toUpload, attempt);
    },
    [accept, announce, compress, maxBytes, startUpload, t],
  );

  const cancel = React.useCallback(() => {
    attemptRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setProgress(0);
    setError(null);
    setState("idle");
    announce("");
  }, [announce]);

  const retry = React.useCallback(() => {
    const file = lastFileRef.current;
    if (file === null) return;
    attemptRef.current += 1;
    const attempt = attemptRef.current;
    setError(null);
    void startUpload(file, attempt);
  }, [startUpload]);

  const confirmRemove = React.useCallback(async () => {
    if (asset === null) return;
    try {
      await onRemove?.(asset);
      setAsset(null);
      setConfirmingRemove(false);
      setPreviewUrl(null);
      setState("idle");
      setError(null);
      announce("");
    } catch {
      setError(t("files.dropzone.errors.remove"));
    }
  }, [announce, asset, onRemove, t]);

  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (state !== "idle" && state !== "drag-over") return;
    const file = event.dataTransfer.files?.[0];
    if (file !== undefined) void handleFile(file);
  };

  const busy =
    state === "validating" ||
    state === "compressing" ||
    state === "uploading" ||
    state === "processing";

  return (
    <div
      data-testid="file-dropzone"
      data-state={state}
      className={cn("flex flex-col gap-3", className)}
    >
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      <div
        data-testid="file-dropzone-zone"
        onDragOver={(event) => {
          event.preventDefault();
          if (state === "idle") setState("drag-over");
        }}
        onDragLeave={() => {
          if (state === "drag-over") setState("idle");
        }}
        onDrop={onDrop}
        className={cn(
          "flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed border-border-strong bg-surface p-6 text-center",
          state === "drag-over" && "border-primary bg-primary-subtle",
        )}
      >
        {state === "ready" && asset !== null ? (
          <div className="flex w-full flex-col items-center gap-3">
            {previewUrl !== null ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={previewUrl}
                alt={asset.originalName ?? "Uploaded file"}
                className="max-h-40 rounded-md border border-border"
              />
            ) : (
              <FileText aria-hidden="true" className="size-10 text-primary" />
            )}
            <div className="flex flex-col items-center gap-1">
              <p className="flex items-center gap-2 text-sm font-medium text-text">
                <CheckCircle2
                  aria-hidden="true"
                  className="size-4 text-success"
                />
                {asset.originalName ?? t("files.dropzone.states.ready")}
              </p>
              <p className="text-xs text-text-muted">
                {formatBytes(Number(asset.bytes))}
              </p>
            </div>
            {confirmingRemove ? (
              <div
                role="group"
                aria-label={t("files.dropzone.removeConfirm")}
                className="flex flex-col items-center gap-2"
              >
                <p className="text-sm text-text">
                  {t("files.dropzone.removeConfirm")}
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setConfirmingRemove(false)}
                  >
                    {t("files.dropzone.removeCancel")}
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => void confirmRemove()}
                  >
                    {t("files.dropzone.remove")}
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setConfirmingRemove(true)}
              >
                <X aria-hidden="true" className="size-4" />
                {t("files.dropzone.remove")}
              </Button>
            )}
          </div>
        ) : (
          <>
            <Upload aria-hidden="true" className="size-8 text-text-muted" />
            <p className="text-sm text-text">
              {state === "drag-over"
                ? t("files.dropzone.dropNow")
                : t("files.dropzone.title")}
            </p>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              {t("files.dropzone.choose")}
            </Button>
            <p className="text-xs text-text-subtle">
              {t("files.dropzone.hint", { size: formatBytes(maxBytes) })}
            </p>
          </>
        )}

        <input
          ref={inputRef}
          data-testid="file-dropzone-input"
          type="file"
          className="sr-only"
          accept={accept.join(",")}
          aria-label={t("files.dropzone.choose")}
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file !== undefined) void handleFile(file);
          }}
        />
      </div>

      {state === "validating" ||
      state === "compressing" ||
      state === "processing" ? (
        <p className="flex items-center gap-2 text-sm text-text-muted">
          <Loader2
            aria-hidden="true"
            className="size-4 motion-safe:animate-spin"
          />
          {state === "validating"
            ? t("files.dropzone.states.validating")
            : state === "compressing"
              ? t("files.dropzone.states.compressing")
              : t("files.dropzone.states.processing")}
        </p>
      ) : null}

      {state === "uploading" ? (
        <div className="flex flex-col gap-2">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            aria-label={t("files.dropzone.states.uploadingPercent", {
              percent: progress,
            })}
            className="h-2 w-full overflow-hidden rounded-full bg-surface-2"
          >
            <div
              className="h-full bg-primary transition-[width] duration-[var(--duration-normal)]"
              style={{ width: `${progress}%` }}
            />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm text-text-muted">
              {t("files.dropzone.states.uploadingPercent", {
                percent: progress,
              })}
            </span>
            <Button variant="ghost" size="sm" onClick={cancel}>
              {t("files.dropzone.cancel")}
            </Button>
          </div>
        </div>
      ) : null}

      {state === "compressing" ? (
        <div>
          <Button variant="ghost" size="sm" onClick={cancel}>
            {t("files.dropzone.cancel")}
          </Button>
        </div>
      ) : null}

      {error !== null &&
      (state === "rejected" || state === "failed" || state === "ready") ? (
        <p
          id="file-dropzone-error"
          role="alert"
          className="flex items-start gap-2 text-sm text-danger"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      ) : null}

      {state === "rejected" ? (
        <div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setError(null);
              setState("idle");
              inputRef.current?.click();
            }}
          >
            {t("files.dropzone.chooseAnother")}
          </Button>
        </div>
      ) : null}

      {state === "failed" ? (
        <div>
          <Button variant="secondary" size="sm" onClick={retry}>
            <RotateCcw aria-hidden="true" className="size-4" />
            {t("files.dropzone.retry")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
