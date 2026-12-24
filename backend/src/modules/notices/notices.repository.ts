import { Inject, Injectable } from "@nestjs/common";
import type { NoticeListQuery } from "@sms/contracts";
import {
  escapeLike,
  paginationArgs,
} from "../../common/pagination/pagination.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import type { Prisma } from "../../generated/prisma/client.js";

export const NOTICE_INCLUDE = {
  audience: {
    include: { class: { select: { id: true, name: true } } },
    orderBy: { createdAt: "asc" },
  },
  createdBy: { select: { name: true } },
  publishedBy: { select: { name: true } },
} as const;
export type NoticeRow = Prisma.NoticeGetPayload<{
  include: typeof NOTICE_INCLUDE;
}>;

export interface NoticeWriteData {
  readonly title: string;
  readonly body: string;
  readonly audienceType: "all" | "roles" | "classes";
  readonly roles: readonly string[];
  readonly classIds: readonly string[];
  readonly publishAt: Date | null;
  readonly expiresAt: Date | null;
  readonly isPinned: boolean;
}

export interface FeedCursor {
  readonly publishedAt: Date;
  readonly id: string;
}

export interface FeedWhere {
  readonly role: "school_admin" | "teacher" | "accountant";
  readonly classIds: readonly string[];
  readonly cursor: FeedCursor | null;
  readonly take: number;
  readonly now: Date;
}

/** Notice feed/reader helpers + CRUD (P12-02, 05_Schema §3.9). Tenant-scoped only. */
@Injectable()
export class NoticesRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  async list(
    ctx: TenantCtx,
    query: NoticeListQuery,
  ): Promise<{ rows: NoticeRow[]; totalItems: number }> {
    const client = this.db.forTenant(ctx);
    const where: Prisma.NoticeWhereInput = {
      deletedAt: null,
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.audienceType !== undefined
        ? { audienceType: query.audienceType }
        : {}),
      ...(query.search !== undefined
        ? {
            title: {
              contains: escapeLike(query.search),
              mode: "insensitive" as const,
            },
          }
        : {}),
    };
    const { skip, take } = paginationArgs(query);
    const orderBy = this.orderBy(query.sortBy, query.sortOrder);
    const [rows, totalItems] = await Promise.all([
      client.notice.findMany({
        where,
        include: NOTICE_INCLUDE,
        orderBy,
        skip,
        take,
      }),
      client.notice.count({ where }),
    ]);
    return { rows, totalItems };
  }

  private orderBy(
    sortBy: NoticeListQuery["sortBy"],
    sortOrder: "asc" | "desc",
  ): Prisma.NoticeOrderByWithRelationInput[] {
    const direction = sortOrder;
    switch (sortBy) {
      case "title":
        return [{ title: direction }, { id: direction }];
      case "status":
        return [{ status: direction }, { id: direction }];
      case "publishAt":
        return [{ publishAt: direction }, { id: direction }];
      case "updatedAt":
        return [{ updatedAt: direction }, { id: direction }];
      case "createdAt":
      default:
        return [{ createdAt: direction }, { id: direction }];
    }
  }

  findById(ctx: TenantCtx, id: string): Promise<NoticeRow | null> {
    return this.db.forTenant(ctx).notice.findFirst({
      where: { id, deletedAt: null },
      include: NOTICE_INCLUDE,
    });
  }

  async create(
    ctx: TenantCtx,
    schoolId: string,
    createdById: string,
    data: NoticeWriteData,
  ): Promise<string> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const notice = await tx.notice.create({
        data: {
          schoolId,
          title: data.title,
          body: data.body,
          audienceType: data.audienceType,
          publishAt: data.publishAt,
          expiresAt: data.expiresAt,
          isPinned: data.isPinned,
          createdById,
        },
        select: { id: true },
      });
      await this.insertAudience(tx, schoolId, notice.id, data);
      return notice.id;
    });
  }

  private async insertAudience(
    tx: Prisma.TransactionClient,
    schoolId: string,
    noticeId: string,
    data: NoticeWriteData,
  ): Promise<void> {
    const rows: Prisma.NoticeAudienceCreateManyInput[] = [];
    if (data.audienceType === "roles") {
      for (const role of new Set(data.roles)) {
        rows.push({
          schoolId,
          noticeId,
          role: role as "school_admin" | "teacher" | "accountant",
        });
      }
    }
    if (data.audienceType === "classes") {
      for (const classId of new Set(data.classIds)) {
        rows.push({ schoolId, noticeId, classId });
      }
    }
    if (rows.length > 0) await tx.noticeAudience.createMany({ data: rows });
  }

  /** Optimistic update (`WHERE id AND version`); returns false when stale. */
  async update(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
    version: number,
    data: Partial<NoticeWriteData>,
    replaceAudience: boolean,
  ): Promise<"updated" | "conflict" | "not_found"> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const existing = await tx.notice.findFirst({
        where: { id, deletedAt: null },
        select: { id: true, version: true },
      });
      if (existing === null) return "not_found";
      const result = await tx.notice.updateMany({
        where: { id, version, deletedAt: null },
        data: {
          ...(data.title !== undefined ? { title: data.title } : {}),
          ...(data.body !== undefined ? { body: data.body } : {}),
          ...(data.audienceType !== undefined
            ? { audienceType: data.audienceType }
            : {}),
          ...(data.publishAt !== undefined
            ? { publishAt: data.publishAt }
            : {}),
          ...(data.expiresAt !== undefined
            ? { expiresAt: data.expiresAt }
            : {}),
          ...(data.isPinned !== undefined ? { isPinned: data.isPinned } : {}),
          version: { increment: 1 },
        },
      });
      if (result.count === 0) return "conflict";
      if (replaceAudience) {
        await tx.noticeAudience.deleteMany({ where: { noticeId: id } });
        await this.insertAudience(tx, schoolId, id, {
          title: data.title ?? "",
          body: data.body ?? "",
          audienceType: data.audienceType ?? "all",
          roles: data.roles ?? [],
          classIds: data.classIds ?? [],
          publishAt: data.publishAt ?? null,
          expiresAt: data.expiresAt ?? null,
          isPinned: data.isPinned ?? false,
        });
      }
      return "updated";
    });
  }

  async softDelete(ctx: TenantCtx, id: string): Promise<boolean> {
    const result = await this.db.forTenant(ctx).notice.updateMany({
      where: { id, deletedAt: null },
      data: { deletedAt: new Date(), version: { increment: 1 } },
    });
    return result.count === 1;
  }

  /** Publish now or schedule: only draft/scheduled notices can move. */
  async markPublished(
    ctx: TenantCtx,
    id: string,
    publishedById: string,
    at: Date,
  ): Promise<boolean> {
    const result = await this.db.forTenant(ctx).notice.updateMany({
      where: { id, deletedAt: null, status: { in: ["draft", "scheduled"] } },
      data: {
        status: "published",
        publishedAt: at,
        publishedById,
        version: { increment: 1 },
      },
    });
    return result.count === 1;
  }

  async markScheduled(
    ctx: TenantCtx,
    id: string,
    publishAt: Date,
  ): Promise<boolean> {
    const result = await this.db.forTenant(ctx).notice.updateMany({
      where: { id, deletedAt: null, status: { in: ["draft", "scheduled"] } },
      data: { status: "scheduled", publishAt, version: { increment: 1 } },
    });
    return result.count === 1;
  }

  async markArchived(ctx: TenantCtx, id: string): Promise<boolean> {
    const result = await this.db.forTenant(ctx).notice.updateMany({
      where: { id, deletedAt: null, status: { not: "archived" } },
      data: { status: "archived", version: { increment: 1 } },
    });
    return result.count === 1;
  }

  async existingClassIds(
    ctx: TenantCtx,
    ids: readonly string[],
  ): Promise<string[]> {
    if (ids.length === 0) return [];
    const rows = await this.db.forTenant(ctx).class.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  /** Class ids a teacher is actively assigned to (used for audience matching). */
  async activeClassIdsForUser(
    ctx: TenantCtx,
    userId: string,
  ): Promise<string[]> {
    const client = this.db.forTenant(ctx);
    const teacher = await client.teacher.findFirst({
      where: { userId, deletedAt: null, status: "active" },
      select: { id: true },
    });
    if (teacher === null) return [];
    const assignments = await client.teacherAssignment.findMany({
      where: { teacherId: teacher.id, isActive: true },
      select: { classId: true },
    });
    return [...new Set(assignments.map((row) => row.classId))];
  }

  async feed(ctx: TenantCtx, where: FeedWhere): Promise<NoticeRow[]> {
    const client = this.db.forTenant(ctx);
    const audienceOr: Prisma.NoticeWhereInput[] = [
      { audienceType: "all" },
      {
        audienceType: "roles",
        audience: { some: { role: where.role } },
      },
    ];
    if (where.classIds.length > 0) {
      audienceOr.push({
        audienceType: "classes",
        audience: { some: { classId: { in: [...where.classIds] } } },
      });
    }
    if (where.role === "school_admin") {
      // School Admins manage every audience, including class-targeted notices.
      audienceOr.push({ audienceType: "classes" });
    }

    const cursorWhere: Prisma.NoticeWhereInput | null =
      where.cursor === null
        ? null
        : {
            OR: [
              { publishedAt: { lt: where.cursor.publishedAt } },
              {
                publishedAt: where.cursor.publishedAt,
                id: { lt: where.cursor.id },
              },
            ],
          };

    const filters: Prisma.NoticeWhereInput = {
      deletedAt: null,
      status: "published",
      publishedAt: { not: null },
      OR: [{ expiresAt: null }, { expiresAt: { gt: where.now } }],
    };

    return client.notice.findMany({
      where: {
        AND: [
          filters,
          { OR: audienceOr },
          ...(cursorWhere === null ? [] : [cursorWhere]),
        ],
      },
      include: NOTICE_INCLUDE,
      orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
      take: where.take,
    });
  }

  /**
   * Due scheduled notices across schools (platform read). The scheduler then
   * switches to each notice's school tenant context for the update.
   */
  async dueScheduledAcrossSchools(now: Date): Promise<
    Array<{
      id: string;
      schoolId: string;
      createdById: string;
      publishAt: Date | null;
    }>
  > {
    return this.db.forTenant({ platformMode: true }).notice.findMany({
      where: {
        status: "scheduled",
        deletedAt: null,
        publishAt: { not: null, lte: now },
      },
      select: { id: true, schoolId: true, createdById: true, publishAt: true },
      orderBy: { publishAt: "asc" },
      take: 200,
    });
  }

  async publishDue(
    ctx: TenantCtx,
    id: string,
    publishedById: string,
    at: Date,
  ): Promise<boolean> {
    const result = await this.db.forTenant(ctx).notice.updateMany({
      where: { id, status: "scheduled", deletedAt: null },
      data: {
        status: "published",
        publishedAt: at,
        publishedById,
        version: { increment: 1 },
      },
    });
    return result.count === 1;
  }

  // -------------------------------------------------------------------------
  // Read receipts
  // -------------------------------------------------------------------------

  async readReceipts(
    ctx: TenantCtx,
    userId: string,
    noticeIds: readonly string[],
  ): Promise<Map<string, Date>> {
    if (noticeIds.length === 0) return new Map();
    const rows = await this.db.forTenant(ctx).noticeRead.findMany({
      where: { userId, noticeId: { in: [...noticeIds] } },
      select: { noticeId: true, readAt: true },
    });
    return new Map(rows.map((row) => [row.noticeId, row.readAt]));
  }

  async upsertRead(
    ctx: TenantCtx,
    schoolId: string,
    noticeId: string,
    userId: string,
    readAt: Date,
  ): Promise<Date> {
    const row = await this.db.forTenant(ctx).noticeRead.upsert({
      where: { noticeId_userId: { noticeId, userId } },
      create: { schoolId, noticeId, userId, readAt },
      update: {},
      select: { readAt: true },
    });
    return row.readAt;
  }

  // -------------------------------------------------------------------------
  // Attachments (file_assets linked with linkedEntityType = 'notice')
  // -------------------------------------------------------------------------

  async attachmentsFor(
    ctx: TenantCtx,
    noticeIds: readonly string[],
  ): Promise<
    Array<{
      id: string;
      linkedEntityId: string | null;
      originalName: string | null;
      mimeType: string;
      bytes: bigint;
      createdAt: Date;
    }>
  > {
    if (noticeIds.length === 0) return [];
    return this.db.forTenant(ctx).fileAsset.findMany({
      where: {
        linkedEntityType: "notice",
        linkedEntityId: { in: [...noticeIds] },
        deletedAt: null,
        status: "ready",
      },
      select: {
        id: true,
        linkedEntityId: true,
        originalName: true,
        mimeType: true,
        bytes: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    });
  }

  findReadyFile(
    ctx: TenantCtx,
    fileId: string,
  ): Promise<{
    id: string;
    kind: string;
    status: string;
    mimeType: string;
  } | null> {
    return this.db.forTenant(ctx).fileAsset.findFirst({
      where: { id: fileId, deletedAt: null },
      select: { id: true, kind: true, status: true, mimeType: true },
    });
  }

  async linkFile(
    ctx: TenantCtx,
    fileId: string,
    noticeId: string,
  ): Promise<boolean> {
    const result = await this.db.forTenant(ctx).fileAsset.updateMany({
      where: { id: fileId, deletedAt: null, status: "ready" },
      data: {
        kind: "notice_attachment",
        linkedEntityType: "notice",
        linkedEntityId: noticeId,
      },
    });
    return result.count === 1;
  }

  async unlinkFile(
    ctx: TenantCtx,
    fileId: string,
    noticeId: string,
  ): Promise<boolean> {
    const result = await this.db.forTenant(ctx).fileAsset.updateMany({
      where: {
        id: fileId,
        linkedEntityType: "notice",
        linkedEntityId: noticeId,
        deletedAt: null,
      },
      data: { linkedEntityType: null, linkedEntityId: null },
    });
    return result.count === 1;
  }
}
