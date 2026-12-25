import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import type { FileAsset, FileDeleted } from "@sms/contracts";
import { Audit } from "../../common/decorators/audit.decorator.js";
import {
  CurrentTenant,
  type CurrentTenantData,
} from "../../common/decorators/current-tenant.decorator.js";
import {
  CurrentUser,
  type CurrentUserData,
} from "../../common/decorators/current-user.decorator.js";
import { RawResponse } from "../../common/decorators/raw-response.decorator.js";
import { RequirePermission } from "../../common/decorators/require-permission.decorator.js";
import { RateLimit } from "../../common/throttle/throttle.config.js";
import { AppError } from "../../common/errors/app-error.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import { FilesService } from "./files.service.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireTenant(tenant: CurrentTenantData): string {
  if (tenant.schoolId === undefined) throw new AppError("FORBIDDEN");
  return tenant.schoolId;
}

function requireUser(user: CurrentUserData): string {
  if (user.userId === undefined) throw new AppError("UNAUTHENTICATED");
  return user.userId;
}

/** Malformed ids answer 404 exactly like foreign ids (no existence hint). */
function requireUuid(id: string): string {
  if (!UUID_PATTERN.test(id)) throw new AppError("NOT_FOUND");
  return id;
}

function contentDisposition(fileName: string): string {
  const ascii = fileName
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_")
    .slice(0, 120);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/**
 * Files endpoints (P6-03 upload, P6-05 download/delete, TRD §3.5/§3.7,
 * ADR-013). Downloads always stream through this authorised endpoint — there
 * is no direct or signed URL in the MVP. The storage key never appears in a
 * response or request.
 */
@Controller("files")
export class FilesController {
  constructor(@Inject(FilesService) private readonly files: FilesService) {}

  @RequirePermission("files.upload")
  @RateLimit("upload")
  @Post()
  @UseInterceptors(FileInterceptor("file"))
  @Audit({ action: "file.uploaded", targetType: "file" })
  upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: Record<string, unknown> | undefined,
    @CurrentUser() user: CurrentUserData,
    @CurrentTenant() tenant: CurrentTenantData,
  ): Promise<FileAsset> {
    const schoolId = requireTenant(tenant);
    const ctx: TenantCtx = { schoolId, userId: requireUser(user) };
    return this.files.upload(
      ctx,
      schoolId,
      requireUser(user),
      file,
      body ?? {},
    );
  }

  @RequirePermission("files.read")
  @Get(":id")
  get(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<FileAsset> {
    const schoolId = requireTenant(tenant);
    return this.files.get(
      { schoolId, userId: requireUser(user) },
      schoolId,
      requireUuid(id),
      { userId: requireUser(user), role: user.role },
    );
  }

  @RequirePermission("files.read")
  @Get(":id/content")
  @RawResponse()
  async content(
    @Param("id") id: string,
    @Query("variant") variant: string | undefined,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
    @Res() res: Response,
  ): Promise<void> {
    const schoolId = requireTenant(tenant);
    const file = await this.files.openContent(
      { schoolId, userId: requireUser(user) },
      schoolId,
      requireUuid(id),
      typeof variant === "string" ? variant : undefined,
      { userId: requireUser(user), role: user.role },
    );
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("Content-Length", String(file.bytes));
    res.setHeader("Content-Disposition", contentDisposition(file.fileName));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    try {
      await pipeline(file.stream as Readable, res);
    } catch {
      // Client aborted the download or the stream ended early; the response
      // is already committed.
      if (!res.writableEnded) res.end();
    }
  }

  @RequirePermission("files.delete")
  @Delete(":id")
  @Audit({ action: "file.deleted", targetType: "file" })
  remove(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<FileDeleted> {
    const schoolId = requireTenant(tenant);
    return this.files.remove(
      { schoolId, userId: requireUser(user) },
      schoolId,
      requireUuid(id),
      { userId: requireUser(user), role: user.role },
    );
  }
}
