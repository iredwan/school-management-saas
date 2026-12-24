import { Inject, Injectable } from "@nestjs/common";
import type { FileAsset, Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";

export type FileAssetWithVariants = Prisma.FileAssetGetPayload<{
  include: { variants: true };
}>;

export interface CreatePendingFileInput {
  readonly storageKey: string;
  readonly originalName: string | null;
  readonly mimeType: string;
  readonly bytes: bigint;
  readonly checksumSha256: Uint8Array<ArrayBuffer>;
  readonly kind:
    | "profile_photo"
    | "admission_document"
    | "teacher_document"
    | "notice_attachment"
    | "result_attachment"
    | "other";
  readonly linkedEntityType: string | null;
  readonly linkedEntityId: string | null;
  readonly uploadedById: string;
}

export interface ReadyFileInput {
  readonly mimeType: string;
  readonly bytes: bigint;
  readonly width: number | null;
  readonly height: number | null;
  readonly checksumSha256: Uint8Array<ArrayBuffer>;
  readonly variants: ReadonlyArray<{
    readonly label: string;
    readonly storageKey: string;
    readonly bytes: bigint;
    readonly width: number;
    readonly height: number;
  }>;
}

/**
 * Files repository (P6-03…P6-06, 05_Schema §3.10). Every statement runs through
 * the tenant-scoped Prisma client so RLS confines rows to the active school
 * (platform mode is only used by the P6-06 housekeeping job).
 */
@Injectable()
export class FilesRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  create(
    ctx: TenantCtx,
    schoolId: string,
    input: CreatePendingFileInput,
  ): Promise<FileAsset> {
    return this.db.forTenant(ctx).fileAsset.create({
      data: {
        schoolId,
        storageKey: input.storageKey,
        originalName: input.originalName,
        mimeType: input.mimeType,
        bytes: input.bytes,
        checksumSha256: input.checksumSha256,
        kind: input.kind,
        linkedEntityType: input.linkedEntityType,
        linkedEntityId: input.linkedEntityId,
        status: "pending",
        uploadedById: input.uploadedById,
      },
    });
  }

  /** pending -> processing (the bytes are being written/processed). */
  async markProcessing(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
  ): Promise<void> {
    await this.db.forTenant(ctx).fileAsset.updateMany({
      where: { id, schoolId, status: "pending" },
      data: { status: "processing", version: { increment: 1 } },
    });
  }

  /** processing -> ready: metadata + variants are persisted atomically. */
  async markReady(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
    input: ReadyFileInput,
  ): Promise<FileAssetWithVariants | null> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const updated = await tx.fileAsset.updateMany({
        where: { id, schoolId },
        data: {
          status: "ready",
          mimeType: input.mimeType,
          bytes: input.bytes,
          width: input.width,
          height: input.height,
          checksumSha256: input.checksumSha256,
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) return null;
      for (const variant of input.variants) {
        await tx.fileAssetVariant.create({
          data: {
            schoolId,
            fileId: id,
            label: variant.label,
            storageKey: variant.storageKey,
            bytes: variant.bytes,
            width: variant.width,
            height: variant.height,
          },
        });
      }
      return tx.fileAsset.findUnique({
        where: { id },
        include: { variants: true },
      });
    });
  }

  findById(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
  ): Promise<FileAssetWithVariants | null> {
    return this.db.forTenant(ctx).fileAsset.findFirst({
      where: { id, schoolId, deletedAt: null },
      include: { variants: true },
    });
  }

  /** Removes a metadata row (failed upload rollback / orphan cleanup). */
  async deleteRow(ctx: TenantCtx, schoolId: string, id: string): Promise<void> {
    await this.db.tenantTransaction(ctx, async (tx) => {
      await tx.fileAssetVariant.deleteMany({
        where: { fileId: id, schoolId },
      });
      await tx.fileAsset.deleteMany({ where: { id, schoolId } });
    });
  }

  /** Soft delete: marks the row and schedules the purge after retention. */
  async softDelete(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
    purgeAfter: Date,
  ): Promise<FileAsset | null> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const updated = await tx.fileAsset.updateMany({
        where: { id, schoolId, deletedAt: null },
        data: { deletedAt: new Date(), purgeAfter, version: { increment: 1 } },
      });
      if (updated.count !== 1) return null;
      return tx.fileAsset.findUnique({ where: { id } });
    });
  }

  /** Bytes currently held by the school (quota usage, 05_Schema §3.10). */
  async usedBytes(ctx: TenantCtx, schoolId: string): Promise<bigint> {
    const result = await this.db.forTenant(ctx).fileAsset.aggregate({
      _sum: { bytes: true },
      where: { schoolId, deletedAt: null },
    });
    return result._sum.bytes ?? 0n;
  }

  /** The school's storage quota in bytes (defaults to 5 GiB). */
  async quotaBytes(ctx: TenantCtx, schoolId: string): Promise<bigint> {
    const settings = await this.db
      .forTenant(ctx)
      .schoolSetting.findUnique({ where: { schoolId } });
    return settings?.storageQuotaBytes ?? 5368709120n;
  }
}
