import { Inject, Injectable } from "@nestjs/common";
import type {
  AttachNoticeFileInput,
  CreateNoticeInput,
  Notice,
  NoticeAudienceType,
  NoticeFeed,
  NoticeFeedQuery,
  NoticeList,
  NoticeListQuery,
  NoticeReadResult,
  PublishNoticeInput,
  Role,
  UpdateNoticeInput,
} from "@sms/contracts";
import { AuditService } from "../../common/audit/audit.service.js";
import { AppError } from "../../common/errors/app-error.js";
import {
  conflict,
  requireUuid,
  validation,
} from "../../common/http/tenant-helpers.js";
import { decodeCursor, encodeCursor } from "../../common/pagination/cursor.js";
import { buildPageResult } from "../../common/pagination/pagination.js";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import {
  NoticesRepository,
  type NoticeRow,
  type NoticeWriteData,
} from "./notices.repository.js";

export interface NoticesCaller {
  readonly userId: string;
  readonly role?: Role | undefined;
}

interface AttachmentRow {
  id: string;
  linkedEntityId: string | null;
  originalName: string | null;
  mimeType: string;
  bytes: bigint;
  createdAt: Date;
}

const ATTACHMENT_MIME_ALLOWLIST = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

function iso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function toNotice(
  row: NoticeRow,
  readAt: Date | undefined,
  attachments: readonly AttachmentRow[],
): Notice {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    status: row.status,
    audienceType: row.audienceType,
    audience: {
      roles: row.audience
        .filter((entry) => entry.role !== null)
        .map((entry) => ({
          id: entry.id,
          role: entry.role as "school_admin" | "teacher" | "accountant",
        })),
      classes: row.audience
        .filter((entry) => entry.classId !== null && entry.class !== null)
        .map((entry) => ({
          id: entry.id,
          classId: entry.classId as string,
          className: entry.class?.name ?? "",
        })),
    },
    publishAt: iso(row.publishAt),
    publishedAt: iso(row.publishedAt),
    publishedByName: row.publishedBy?.name ?? null,
    expiresAt: iso(row.expiresAt),
    isPinned: row.isPinned,
    createdByName: row.createdBy.name,
    attachments: attachments
      .filter((file) => file.linkedEntityId === row.id)
      .map((file) => ({
        id: file.id,
        originalName: file.originalName,
        mimeType: file.mimeType,
        bytes: String(file.bytes),
        createdAt: file.createdAt.toISOString(),
      })),
    readAt: readAt === undefined ? null : readAt.toISOString(),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Notices service (P12-02): CRUD, publish/schedule, audience-authorised feed
 * with a signed cursor (AppFlow §5.9, US-060, 05_Schema §3.9). Notice bodies
 * are plain text/Markdown and never rendered as raw HTML by the API.
 */
@Injectable()
export class NoticesService {
  constructor(
    @Inject(NoticesRepository) private readonly repo: NoticesRepository,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private cursorSecret(): string {
    return this.config.CURSOR_HMAC_SECRET;
  }

  // -------------------------------------------------------------------------
  // Admin / composer list + detail
  // -------------------------------------------------------------------------

  async list(ctx: TenantCtx, query: NoticeListQuery): Promise<NoticeList> {
    const { rows, totalItems } = await this.repo.list(ctx, query);
    const ids = rows.map((row) => row.id);
    const [attachments, receipts] = await Promise.all([
      this.repo.attachmentsFor(ctx, ids),
      ctx.userId === undefined
        ? Promise.resolve(new Map<string, Date>())
        : this.repo.readReceipts(ctx, ctx.userId, ids),
    ]);
    return buildPageResult(
      rows.map((row) => toNotice(row, receipts.get(row.id), attachments)),
      totalItems,
      query,
    );
  }

  async get(
    ctx: TenantCtx,
    caller: NoticesCaller,
    rawId: string,
    canPublish: boolean,
  ): Promise<Notice> {
    const id = requireUuid(rawId);
    const row = await this.repo.findById(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");

    if (!canPublish) {
      const allowed = await this.readerCanSee(ctx, caller, row);
      if (!allowed) throw new AppError("NOT_FOUND");
    }

    const [attachments, receipts] = await Promise.all([
      this.repo.attachmentsFor(ctx, [row.id]),
      this.repo.readReceipts(ctx, caller.userId, [row.id]),
    ]);
    return toNotice(row, receipts.get(row.id), attachments);
  }

  private async readerCanSee(
    ctx: TenantCtx,
    caller: NoticesCaller,
    row: NoticeRow,
  ): Promise<boolean> {
    if (row.status !== "published") return false;
    if (row.expiresAt !== null && row.expiresAt.getTime() <= Date.now()) {
      return false;
    }
    if (row.audienceType === "all") return true;
    const role = caller.role;
    if (role === undefined) return false;
    if (row.audienceType === "roles") {
      return row.audience.some((entry) => entry.role === role);
    }
    // audienceType === 'classes'
    if (role === "school_admin") return true;
    if (role !== "teacher") return false;
    const classIds = await this.repo.activeClassIdsForUser(ctx, caller.userId);
    return row.audience.some(
      (entry) => entry.classId !== null && classIds.includes(entry.classId),
    );
  }

  // -------------------------------------------------------------------------
  // Create / update / delete
  // -------------------------------------------------------------------------

  async create(
    ctx: TenantCtx,
    schoolId: string,
    caller: NoticesCaller,
    input: CreateNoticeInput,
  ): Promise<Notice> {
    await this.assertClassTargets(ctx, input.audienceClassIds);
    const data: NoticeWriteData = {
      title: input.title,
      body: input.body,
      audienceType: input.audienceType,
      roles: input.audienceRoles ?? [],
      classIds: input.audienceClassIds ?? [],
      publishAt:
        input.publishAt === undefined ? null : new Date(input.publishAt),
      expiresAt:
        input.expiresAt === undefined ? null : new Date(input.expiresAt),
      isPinned: input.isPinned ?? false,
    };
    if (
      data.expiresAt !== null &&
      data.publishAt !== null &&
      data.expiresAt.getTime() <= data.publishAt.getTime()
    ) {
      throw validation({ expiresAt: "Expiry must be after the publish time." });
    }
    const id = await this.repo.create(ctx, schoolId, caller.userId, data);
    await this.audit.record({
      action: "notice.created",
      targetType: "notice",
      targetId: id,
      summary: {
        audienceType: data.audienceType,
        roleTargets: data.roles.length,
        classTargets: data.classIds.length,
      },
    });
    return this.get(ctx, caller, id, true);
  }

  async update(
    ctx: TenantCtx,
    schoolId: string,
    caller: NoticesCaller,
    rawId: string,
    input: UpdateNoticeInput,
  ): Promise<Notice> {
    const id = requireUuid(rawId);
    const existing = await this.repo.findById(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");

    const audienceTouched =
      input.audienceType !== undefined ||
      input.audienceRoles !== undefined ||
      input.audienceClassIds !== undefined;

    let effectiveType: NoticeAudienceType | undefined;
    let roles: string[] | undefined;
    let classIds: string[] | undefined;
    if (audienceTouched) {
      effectiveType = input.audienceType ?? existing.audienceType;
      const existingRoles = existing.audience
        .filter((entry) => entry.role !== null)
        .map((entry) => entry.role as string);
      const existingClasses = existing.audience
        .filter((entry) => entry.classId !== null)
        .map((entry) => entry.classId as string);
      roles =
        input.audienceRoles ??
        (input.audienceType === undefined ? existingRoles : []);
      classIds =
        input.audienceClassIds ??
        (input.audienceType === undefined ? existingClasses : []);
      if (effectiveType === "roles" && roles.length === 0) {
        throw validation({ audienceRoles: "Choose at least one role." });
      }
      if (effectiveType === "classes" && classIds.length === 0) {
        throw validation({ audienceClassIds: "Choose at least one class." });
      }
      if (effectiveType === "classes") {
        await this.assertClassTargets(ctx, classIds);
      }
    }

    const publishAt =
      input.publishAt === undefined
        ? undefined
        : input.publishAt === null
          ? null
          : new Date(input.publishAt);
    const expiresAt =
      input.expiresAt === undefined
        ? undefined
        : input.expiresAt === null
          ? null
          : new Date(input.expiresAt);
    const effectivePublishAt =
      publishAt === undefined ? existing.publishAt : publishAt;
    const effectiveExpiresAt =
      expiresAt === undefined ? existing.expiresAt : expiresAt;
    if (
      effectivePublishAt !== null &&
      effectiveExpiresAt !== null &&
      effectiveExpiresAt.getTime() <= effectivePublishAt.getTime()
    ) {
      throw validation({ expiresAt: "Expiry must be after the publish time." });
    }

    const result = await this.repo.update(
      ctx,
      schoolId,
      id,
      input.version,
      {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.body !== undefined ? { body: input.body } : {}),
        ...(audienceTouched && effectiveType !== undefined
          ? {
              audienceType: effectiveType,
              roles: roles ?? [],
              classIds: classIds ?? [],
            }
          : {}),
        ...(publishAt !== undefined ? { publishAt } : {}),
        ...(expiresAt !== undefined ? { expiresAt } : {}),
        ...(input.isPinned !== undefined ? { isPinned: input.isPinned } : {}),
      },
      audienceTouched,
    );
    if (result === "not_found") throw new AppError("NOT_FOUND");
    if (result === "conflict") {
      throw conflict(
        "This notice was changed by someone else. Reload and try again.",
      );
    }
    await this.audit.record({
      action: "notice.updated",
      targetType: "notice",
      targetId: id,
      summary: {
        title: input.title !== undefined,
        body: input.body !== undefined,
        audience: audienceTouched,
        publishAt: publishAt !== undefined,
        expiresAt: expiresAt !== undefined,
        isPinned: input.isPinned !== undefined,
      },
    });
    return this.get(ctx, caller, id, true);
  }

  async remove(
    ctx: TenantCtx,
    caller: NoticesCaller,
    rawId: string,
  ): Promise<Notice> {
    const id = requireUuid(rawId);
    const existing = await this.repo.findById(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    const deleted = await this.repo.softDelete(ctx, id);
    if (!deleted) throw new AppError("NOT_FOUND");
    await this.audit.record({
      action: "notice.deleted",
      targetType: "notice",
      targetId: id,
      summary: {},
    });
    const [attachments, receipts] = await Promise.all([
      this.repo.attachmentsFor(ctx, [id]),
      this.repo.readReceipts(ctx, caller.userId, [id]),
    ]);
    return toNotice(existing, receipts.get(id), attachments);
  }

  // -------------------------------------------------------------------------
  // Publish / schedule / archive
  // -------------------------------------------------------------------------

  async publish(
    ctx: TenantCtx,
    caller: NoticesCaller,
    rawId: string,
    input: PublishNoticeInput,
  ): Promise<Notice> {
    const id = requireUuid(rawId);
    const existing = await this.repo.findById(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    if (existing.status !== "draft" && existing.status !== "scheduled") {
      throw conflict("This notice is already published or archived.");
    }
    const now = new Date();
    const scheduledAt =
      input.publishAt === undefined ? null : new Date(input.publishAt);
    if (scheduledAt !== null && scheduledAt.getTime() > now.getTime()) {
      const ok = await this.repo.markScheduled(ctx, id, scheduledAt);
      if (!ok)
        throw conflict("This notice changed state. Reload and try again.");
      await this.audit.record({
        action: "notice.scheduled",
        targetType: "notice",
        targetId: id,
        summary: { publishAt: scheduledAt.toISOString() },
      });
      return this.get(ctx, caller, id, true);
    }
    const ok = await this.repo.markPublished(ctx, id, caller.userId, now);
    if (!ok) throw conflict("This notice changed state. Reload and try again.");
    await this.audit.record({
      action: "notice.published",
      targetType: "notice",
      targetId: id,
      summary: {},
    });
    return this.get(ctx, caller, id, true);
  }

  async archive(
    ctx: TenantCtx,
    caller: NoticesCaller,
    rawId: string,
  ): Promise<Notice> {
    const id = requireUuid(rawId);
    const existing = await this.repo.findById(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    if (existing.status === "archived") {
      return this.get(ctx, caller, id, true);
    }
    const ok = await this.repo.markArchived(ctx, id);
    if (!ok) throw new AppError("NOT_FOUND");
    await this.audit.record({
      action: "notice.archived",
      targetType: "notice",
      targetId: id,
      summary: {},
    });
    return this.get(ctx, caller, id, true);
  }

  // -------------------------------------------------------------------------
  // Feed (cursor, audience-authorised)
  // -------------------------------------------------------------------------

  async feed(
    ctx: TenantCtx,
    caller: NoticesCaller,
    query: NoticeFeedQuery,
  ): Promise<NoticeFeed> {
    const role = caller.role;
    if (role === undefined || role === "super_admin") {
      throw new AppError("FORBIDDEN");
    }
    const classIds =
      role === "teacher"
        ? await this.repo.activeClassIdsForUser(ctx, caller.userId)
        : [];
    const cursor =
      query.cursor === undefined
        ? null
        : (() => {
            const decoded = decodeCursor(query.cursor, this.cursorSecret());
            return {
              publishedAt: new Date(decoded.createdAt),
              id: decoded.id,
            };
          })();
    const rows = await this.repo.feed(ctx, {
      role,
      classIds,
      cursor,
      take: query.limit + 1,
      now: new Date(),
    });
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const ids = page.map((row) => row.id);
    const [attachments, receipts] = await Promise.all([
      this.repo.attachmentsFor(ctx, ids),
      this.repo.readReceipts(ctx, caller.userId, ids),
    ]);
    const items = page.map((row) =>
      toNotice(row, receipts.get(row.id), attachments),
    );
    const last = page[page.length - 1];
    const nextCursor =
      hasMore && last !== undefined && last.publishedAt !== null
        ? encodeCursor(
            {
              createdAt: last.publishedAt.toISOString(),
              id: last.id,
            },
            this.cursorSecret(),
          )
        : null;
    return { items, nextCursor };
  }

  async markRead(
    ctx: TenantCtx,
    schoolId: string,
    caller: NoticesCaller,
    rawId: string,
  ): Promise<NoticeReadResult> {
    const id = requireUuid(rawId);
    const row = await this.repo.findById(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");
    const allowed = await this.readerCanSee(ctx, caller, row);
    if (!allowed) throw new AppError("NOT_FOUND");
    const readAt = await this.repo.upsertRead(
      ctx,
      schoolId,
      id,
      caller.userId,
      new Date(),
    );
    return { noticeId: id, readAt: readAt.toISOString() };
  }

  // -------------------------------------------------------------------------
  // Attachments via files (file_assets linked with linkedEntityType=notice)
  // -------------------------------------------------------------------------

  async attach(
    ctx: TenantCtx,
    caller: NoticesCaller,
    rawId: string,
    input: AttachNoticeFileInput,
  ): Promise<Notice> {
    const id = requireUuid(rawId);
    const notice = await this.repo.findById(ctx, id);
    if (notice === null) throw new AppError("NOT_FOUND");
    const file = await this.repo.findReadyFile(ctx, input.fileId);
    if (file === null) throw new AppError("NOT_FOUND");
    if (file.status !== "ready") {
      throw validation({ fileId: "The file is not ready yet." });
    }
    if (!isAllowedNoticeAttachmentMime(file.mimeType)) {
      throw validation({
        fileId: "Attach a PDF or an image (JPEG, PNG or WebP).",
      });
    }
    // Re-linking an already attached file is idempotent.
    const ready = await this.repo.attachmentsFor(ctx, [id]);
    if (ready.some((entry) => entry.id === input.fileId)) {
      return this.get(ctx, caller, id, true);
    }
    const linkOk = await this.repo.linkFile(ctx, input.fileId, id);
    if (!linkOk) throw new AppError("NOT_FOUND");
    await this.audit.record({
      action: "notice.attachment_added",
      targetType: "notice",
      targetId: id,
      summary: { fileId: input.fileId },
    });
    return this.get(ctx, caller, id, true);
  }

  async detach(
    ctx: TenantCtx,
    caller: NoticesCaller,
    rawId: string,
    rawFileId: string,
  ): Promise<Notice> {
    const id = requireUuid(rawId);
    const fileId = requireUuid(rawFileId);
    const notice = await this.repo.findById(ctx, id);
    if (notice === null) throw new AppError("NOT_FOUND");
    const ok = await this.repo.unlinkFile(ctx, fileId, id);
    if (!ok) throw new AppError("NOT_FOUND");
    await this.audit.record({
      action: "notice.attachment_removed",
      targetType: "notice",
      targetId: id,
      summary: { fileId },
    });
    return this.get(ctx, caller, id, true);
  }

  // -------------------------------------------------------------------------
  // Scheduled publishing (called by the scheduler)
  // -------------------------------------------------------------------------

  async publishDueNotices(now: Date): Promise<number> {
    const due = await this.repo.dueScheduledAcrossSchools(now);
    let published = 0;
    for (const row of due) {
      const ctx: TenantCtx = { schoolId: row.schoolId };
      const at = row.publishAt ?? now;
      const ok = await this.repo.publishDue(ctx, row.id, row.createdById, at);
      if (ok) published += 1;
    }
    return published;
  }

  private async assertClassTargets(
    ctx: TenantCtx,
    ids: readonly string[] | undefined,
  ): Promise<void> {
    if (ids === undefined || ids.length === 0) return;
    const existing = await this.repo.existingClassIds(ctx, ids);
    const missing = ids.filter((id) => !existing.includes(id));
    if (missing.length > 0) {
      throw validation({
        audienceClassIds: "One or more selected classes do not exist.",
      });
    }
  }
}

/** Exposed for the attachment MIME allow-list (kept in sync with files). */
export function isAllowedNoticeAttachmentMime(mime: string): boolean {
  return ATTACHMENT_MIME_ALLOWLIST.has(mime);
}
