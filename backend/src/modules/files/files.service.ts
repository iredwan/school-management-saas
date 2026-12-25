import { createHash, randomUUID } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import { Inject, Injectable } from "@nestjs/common";
import {
  ALLOWED_UPLOAD_MIME_TYPES,
  FILE_PURGE_RETENTION_DAYS,
  UploadFileFieldsSchema,
  type FileAsset,
  type FileDeleted,
  type FileVariantLabel,
} from "@sms/contracts";
import { fileTypeFromFile } from "file-type";
import type { Role } from "@sms/contracts/permissions";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import { AppError } from "../../common/errors/app-error.js";
import { AuditService } from "../../common/audit/audit.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import {
  STORAGE_DRIVER,
  type StorageDriver,
} from "../../storage/storage.types.js";
import {
  ImageProcessingError,
  processImage,
  readImageMetadata,
} from "./image-pipeline.js";
import {
  FilesRepository,
  type FileAssetWithVariants,
} from "./files.repository.js";

/** The subset of a multer disk-storage file the service needs. */
export interface UploadedTempFile {
  readonly path: string;
  readonly size: number;
  readonly originalname: string;
}

const IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export interface FileCaller {
  readonly userId: string;
  readonly role: Role | undefined;
}

/** Linked entity types a non-admin role may read without owning the upload. */
const LINKED_READ_TYPES: Readonly<Record<string, ReadonlySet<string>>> = {
  teacher: new Set(["student", "teacher", "notice"]),
  accountant: new Set(["student", "notice"]),
};

function canReadFile(
  row: {
    readonly uploadedById: string;
    readonly linkedEntityType: string | null;
    readonly linkedEntityId: string | null;
  },
  caller: FileCaller,
): boolean {
  if (caller.role === "school_admin" || caller.role === "super_admin") {
    return true;
  }
  if (row.uploadedById === caller.userId) return true;
  if (row.linkedEntityType === null || row.linkedEntityId === null) {
    return false;
  }
  const allowed =
    caller.role === undefined ? undefined : LINKED_READ_TYPES[caller.role];
  return allowed?.has(row.linkedEntityType) ?? false;
}

function canDeleteFile(
  row: { readonly uploadedById: string },
  caller: FileCaller,
): boolean {
  return caller.role === "school_admin" || row.uploadedById === caller.userId;
}

function sha256(data: Buffer): Uint8Array<ArrayBuffer> {
  const digest = createHash("sha256").update(data).digest();
  const view = new Uint8Array(digest.byteLength);
  view.set(digest);
  return view;
}

/** Random, never user-derived storage key (S-10, TRD §3.7 #2). */
export function newStorageKey(): string {
  return `f-${randomUUID()}`;
}

/** Display-only file name: no path parts, quotes or control characters. */
export function sanitizeOriginalName(name: string): string {
  const base = name.replace(/\\/g, "/").split("/").pop() ?? "";
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "")
    .trim()
    .slice(0, 180);
  return cleaned.length > 0 ? cleaned : "file";
}

export function toFileAsset(row: FileAssetWithVariants): FileAsset {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    mimeType: row.mimeType,
    originalName: row.originalName,
    bytes: row.bytes.toString(),
    width: row.width,
    height: row.height,
    linkedEntityType: row.linkedEntityType,
    linkedEntityId: row.linkedEntityId,
    createdAt: row.createdAt.toISOString(),
    variants: row.variants
      .map((variant) => ({
        label: variant.label as FileVariantLabel,
        width: variant.width,
        height: variant.height,
        bytes: variant.bytes.toString(),
      }))
      .sort((a, b) => Number(a.label) - Number(b.label)),
  };
}

function fieldErrorsFromIssues(
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const key =
      issue.path.length > 0 ? issue.path.map(String).join(".") : "_form";
    errors[key] = errors[key] ?? issue.message;
  }
  return errors;
}

/**
 * Files service (P6-03 upload, P6-05 download/delete). Bytes live on the
 * private local disk under random keys; every read goes through the tenant
 * context so cross-tenant ids answer 404. A failed upload rolls back both the
 * metadata row and every stored object (P6-06 consistency).
 */
@Injectable()
export class FilesService {
  constructor(
    @Inject(FilesRepository) private readonly repo: FilesRepository,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async upload(
    ctx: TenantCtx,
    schoolId: string,
    userId: string,
    file: UploadedTempFile | undefined,
    rawFields: Record<string, unknown>,
  ): Promise<FileAsset> {
    try {
      const parsedFields = UploadFileFieldsSchema.safeParse(rawFields);
      if (!parsedFields.success) {
        throw new AppError("VALIDATION_ERROR", "Validation failed", {
          fieldErrors: fieldErrorsFromIssues(parsedFields.error.issues),
        });
      }
      const fields = parsedFields.data;
      if (file === undefined) {
        throw new AppError("VALIDATION_ERROR", "Validation failed", {
          fieldErrors: { file: "Choose a file to upload." },
        });
      }

      const detected = await fileTypeFromFile(file.path).catch(() => undefined);
      if (
        detected === undefined ||
        !ALLOWED_UPLOAD_MIME_TYPES.includes(
          detected.mime as (typeof ALLOWED_UPLOAD_MIME_TYPES)[number],
        )
      ) {
        throw new AppError(
          "UNSUPPORTED_MEDIA_TYPE",
          "This file type is not supported. Upload a JPEG, PNG, WebP or PDF.",
        );
      }
      const detectedMime = detected.mime;

      const bytes = await readFile(file.path);
      if (bytes.byteLength === 0) {
        throw new AppError("VALIDATION_ERROR", "The file is empty.", {
          fieldErrors: { file: "The file is empty." },
        });
      }

      const isImage = IMAGE_MIME_TYPES.has(detectedMime);
      if (isImage) {
        try {
          await readImageMetadata(bytes, this.config.UPLOAD_MAX_PIXELS);
        } catch (error) {
          if (error instanceof ImageProcessingError) {
            throw new AppError("VALIDATION_ERROR", error.message, {
              fieldErrors: { file: error.message },
            });
          }
          throw error;
        }
      }

      // Storage quota (05_Schema §3.10 storage_quota_bytes).
      const [used, quota] = await Promise.all([
        this.repo.usedBytes(ctx, schoolId),
        this.repo.quotaBytes(ctx, schoolId),
      ]);
      if (used + BigInt(bytes.byteLength) > quota) {
        throw new AppError(
          "PAYLOAD_TOO_LARGE",
          "Storage quota exceeded. Ask your school admin to free space or raise the quota.",
        );
      }

      const row = await this.repo.create(ctx, schoolId, {
        storageKey: newStorageKey(),
        originalName: sanitizeOriginalName(file.originalname),
        mimeType: detectedMime,
        bytes: BigInt(bytes.byteLength),
        checksumSha256: sha256(bytes),
        kind: fields.kind ?? "other",
        linkedEntityType: fields.linkedEntityType ?? null,
        linkedEntityId: fields.linkedEntityId ?? null,
        uploadedById: userId,
      });

      const writtenKeys: string[] = [];
      try {
        await this.repo.markProcessing(ctx, schoolId, row.id);
        let ready: FileAssetWithVariants | null;
        if (isImage) {
          const processed = await processImage(bytes, {
            maxPixels: this.config.UPLOAD_MAX_PIXELS,
          });
          await this.storage.put(row.storageKey, processed.main.data);
          writtenKeys.push(row.storageKey);
          const variants: Array<{
            label: string;
            storageKey: string;
            bytes: bigint;
            width: number;
            height: number;
          }> = [];
          for (const variant of processed.variants) {
            const key = newStorageKey();
            await this.storage.put(key, variant.data);
            writtenKeys.push(key);
            variants.push({
              label: variant.label,
              storageKey: key,
              bytes: BigInt(variant.data.byteLength),
              width: variant.width,
              height: variant.height,
            });
          }
          ready = await this.repo.markReady(ctx, schoolId, row.id, {
            mimeType: processed.main.mimeType,
            bytes: BigInt(processed.main.data.byteLength),
            width: processed.main.width,
            height: processed.main.height,
            checksumSha256: sha256(processed.main.data),
            variants,
          });
        } else {
          await this.storage.put(row.storageKey, bytes);
          writtenKeys.push(row.storageKey);
          ready = await this.repo.markReady(ctx, schoolId, row.id, {
            mimeType: detectedMime,
            bytes: BigInt(bytes.byteLength),
            width: null,
            height: null,
            checksumSha256: sha256(bytes),
            variants: [],
          });
        }
        if (ready === null) {
          throw new AppError(
            "INTERNAL_ERROR",
            "The upload could not be saved.",
          );
        }
        return toFileAsset(ready);
      } catch (error) {
        // Consistency on failure (P6-06): remove every stored object and the
        // metadata row so no orphan bytes remain.
        for (const key of writtenKeys) {
          await this.storage.remove(key).catch(() => undefined);
        }
        await this.repo.deleteRow(ctx, schoolId, row.id).catch(() => undefined);
        if (error instanceof ImageProcessingError) {
          throw new AppError("VALIDATION_ERROR", error.message, {
            fieldErrors: { file: error.message },
          });
        }
        throw error;
      }
    } finally {
      await unlink(file?.path ?? "").catch(() => undefined);
    }
  }

  async get(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
    caller: FileCaller,
  ): Promise<FileAsset> {
    const row = await this.repo.findById(ctx, schoolId, id);
    if (row === null || !canReadFile(row, caller)) {
      throw new AppError("NOT_FOUND");
    }
    return toFileAsset(row);
  }

  /**
   * Authorised stream lookup (P6-05). Foreign, deleted or unknown ids all
   * answer 404 — the storage key is never accepted from the client.
   */
  async openContent(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
    variant: string | undefined,
    caller: FileCaller,
  ): Promise<{
    readonly stream: NodeJS.ReadableStream;
    readonly bytes: number;
    readonly mimeType: string;
    readonly fileName: string;
  }> {
    const row = await this.repo.findById(ctx, schoolId, id);
    if (row === null || row.status !== "ready" || !canReadFile(row, caller)) {
      throw new AppError("NOT_FOUND");
    }

    let storageKey = row.storageKey;
    if (variant !== undefined && variant !== "") {
      const match = row.variants.find((entry) => entry.label === variant);
      if (match === undefined) throw new AppError("NOT_FOUND");
      storageKey = match.storageKey;
    }
    const stored = await this.storage.open(storageKey);
    if (stored === null) throw new AppError("NOT_FOUND");

    await this.audit.record({
      action: "file.downloaded",
      targetType: "file",
      targetId: row.id,
      summary: { variant: variant ?? "original" },
    });

    return {
      stream: stored.stream,
      bytes: stored.bytes,
      mimeType: row.mimeType,
      fileName: row.originalName ?? "file",
    };
  }

  async remove(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
    caller: FileCaller,
  ): Promise<FileDeleted> {
    const existing = await this.repo.findById(ctx, schoolId, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    if (!canDeleteFile(existing, caller)) {
      throw new AppError("FORBIDDEN");
    }
    const purgeAfter = new Date(
      Date.now() + FILE_PURGE_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );
    const deleted = await this.repo.softDelete(ctx, schoolId, id, purgeAfter);
    if (deleted === null) throw new AppError("NOT_FOUND");
    return {
      id: deleted.id,
      deletedAt: (deleted.deletedAt ?? new Date()).toISOString(),
    };
  }
}
