import { z } from "zod";
import {
  fileKindValues,
  fileStatusValues,
  type FileKind,
  type FileStatus,
} from "../enums/index.js";

/**
 * Files domain contracts (P6-01, 05_Schema §3.10, TRD §3.5/§3.7, ADR-013).
 * Uploads are streamed through the API and stored on the host's private disk;
 * downloads always stream back through the authorised endpoint (no direct or
 * signed URLs).
 */

export const FILE_STATUSES = fileStatusValues;
export const FileStatusSchema = z.enum(FILE_STATUSES);

export const FILE_KINDS = fileKindValues;
export const FileKindSchema = z.enum(FILE_KINDS);
export type { FileKind, FileStatus };

/** Detected-MIME allowlist (magic bytes decide — never the client header). */
export const ALLOWED_UPLOAD_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;
export type AllowedUploadMimeType = (typeof ALLOWED_UPLOAD_MIME_TYPES)[number];

/** Image variants generated for photos (05_Schema §3.10). */
export const FILE_VARIANT_LABELS = ["96", "256", "512"] as const;
export type FileVariantLabel = (typeof FILE_VARIANT_LABELS)[number];
export const FileVariantLabelSchema = z.enum(FILE_VARIANT_LABELS);

/** Longest side of the stored main image after resize (P6-04). */
export const IMAGE_MAX_DIMENSION = 2048;

/** Soft-deleted files are purged after this many days (05_Schema §8). */
export const FILE_PURGE_RETENTION_DAYS = 30;

/** Polymorphic link targets accepted on upload (05_Schema §3.10). */
export const FILE_LINK_ENTITY_TYPES = [
  "student",
  "teacher",
  "notice",
  "admission_application",
  "result",
  "other",
] as const;
export type FileLinkEntityType = (typeof FILE_LINK_ENTITY_TYPES)[number];
export const FileLinkEntityTypeSchema = z.enum(FILE_LINK_ENTITY_TYPES);

/**
 * Text fields of the multipart upload (`POST /files`). Strict: unknown keys
 * are rejected (S-04). `linkedEntityType` and `linkedEntityId` are either both
 * present or both absent (05_Schema §3.10).
 */
export const UploadFileFieldsSchema = z
  .strictObject({
    kind: FileKindSchema.optional(),
    linkedEntityType: FileLinkEntityTypeSchema.optional(),
    linkedEntityId: z.string().uuid().optional(),
  })
  .refine(
    (value) =>
      (value.linkedEntityType === undefined) ===
      (value.linkedEntityId === undefined),
    { message: "linkedEntityType and linkedEntityId must be sent together." },
  );
export type UploadFileFieldsInput = z.infer<typeof UploadFileFieldsSchema>;

export const FileAssetVariantSchema = z.strictObject({
  label: FileVariantLabelSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  bytes: z.string(),
});
export type FileAssetVariant = z.infer<typeof FileAssetVariantSchema>;

/** File metadata (never the storage key — keys are internal, S-10). */
export const FileAssetSchema = z.strictObject({
  id: z.string().uuid(),
  kind: FileKindSchema,
  status: FileStatusSchema,
  mimeType: z.string(),
  originalName: z.string().nullable(),
  bytes: z.string(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  linkedEntityType: z.string().nullable(),
  linkedEntityId: z.string().uuid().nullable(),
  createdAt: z.string(),
  variants: z.array(FileAssetVariantSchema),
});
export type FileAsset = z.infer<typeof FileAssetSchema>;

export const FileDeletedSchema = z.strictObject({
  id: z.string().uuid(),
  deletedAt: z.string(),
});
export type FileDeleted = z.infer<typeof FileDeletedSchema>;
