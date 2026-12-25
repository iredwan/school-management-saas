import { Inject, Injectable } from "@nestjs/common";
import type { SchoolStatus, UserStatus } from "@sms/contracts";
import { escapeLike } from "../../common/pagination/pagination.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import type { Prisma, School } from "../../generated/prisma/client.js";

export interface SchoolListArgs {
  readonly search?: string;
  readonly status?: SchoolStatus;
  readonly sortBy?: string;
  readonly sortOrder: "asc" | "desc";
  readonly skip: number;
  readonly take: number;
}

export interface UserListArgs {
  readonly search?: string;
  readonly status?: UserStatus;
  readonly sortBy?: string;
  readonly sortOrder: "asc" | "desc";
  readonly skip: number;
  readonly take: number;
}

export interface PlatformUserRow {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly status: string;
  readonly platformRole: string;
  readonly emailVerifiedAt: Date | null;
  readonly lastLoginAt: Date | null;
  readonly createdAt: Date;
}

export interface PlatformMembershipRow {
  readonly userId: string;
  readonly schoolId: string;
  readonly role: string;
  readonly status: string;
  readonly schoolName: string;
}

export interface AuditFeedArgs {
  readonly cursor: { readonly createdAt: Date; readonly id: string } | null;
  readonly take: number;
  readonly actorUserId?: string;
  readonly action?: string;
  readonly targetType?: string;
  readonly schoolId?: string;
  readonly from?: Date;
  readonly to?: Date;
}

export interface PlatformAuditRow {
  readonly id: string;
  readonly schoolId: string | null;
  readonly action: string;
  readonly actorUserId: string | null;
  readonly actorRole: string | null;
  readonly targetType: string | null;
  readonly targetId: string | null;
  readonly summary: unknown;
  readonly createdAt: Date;
}

function schoolOrderBy(
  sortBy: string | undefined,
  sortOrder: "asc" | "desc",
): Prisma.SchoolOrderByWithRelationInput[] {
  const direction = sortOrder;
  const tiebreak: Prisma.SchoolOrderByWithRelationInput = { id: sortOrder };
  switch (sortBy) {
    case "status":
      return [{ status: direction }, tiebreak];
    case "createdAt":
      return [{ createdAt: direction }, tiebreak];
    case "name":
    default:
      return [{ name: direction }, tiebreak];
  }
}

function userOrderBy(
  sortBy: string | undefined,
  sortOrder: "asc" | "desc",
): Prisma.UserOrderByWithRelationInput[] {
  const direction = sortOrder;
  const tiebreak: Prisma.UserOrderByWithRelationInput = { id: sortOrder };
  switch (sortBy) {
    case "email":
      return [{ email: direction }, tiebreak];
    case "createdAt":
      return [{ createdAt: direction }, tiebreak];
    case "lastLoginAt":
      return [{ lastLoginAt: direction }, tiebreak];
    case "name":
    default:
      return [{ name: direction }, tiebreak];
  }
}

/**
 * Repository for the platform administration APIs (P14-01, US-070). Every
 * read runs in `platform_mode` (05_Schema §2.2 `platform_read` — SELECT only),
 * so the tenant boundary is still enforced by RLS: the rows come back only
 * because the context is platform mode, and the same client cannot write a
 * tenant table that has no `platform_write` policy.
 */
@Injectable()
export class PlatformRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  private ctx(userId: string): TenantCtx {
    return { platformMode: true, userId };
  }

  async listSchools(
    userId: string,
    args: SchoolListArgs,
  ): Promise<{ readonly rows: School[]; readonly total: number }> {
    const escaped =
      args.search === undefined ? undefined : escapeLike(args.search);
    const where: Prisma.SchoolWhereInput = {
      ...(args.status === undefined ? {} : { status: args.status }),
      ...(escaped === undefined
        ? {}
        : {
            OR: [
              { name: { contains: escaped, mode: "insensitive" } },
              { slug: { contains: escaped, mode: "insensitive" } },
            ],
          }),
    };
    const client = this.db.forTenant(this.ctx(userId));
    const [total, rows] = await Promise.all([
      client.school.count({ where }),
      client.school.findMany({
        where,
        orderBy: schoolOrderBy(args.sortBy, args.sortOrder),
        skip: args.skip,
        take: args.take,
      }),
    ]);
    return { rows, total };
  }

  async findSchool(userId: string, schoolId: string): Promise<School | null> {
    return this.db.forTenant(this.ctx(userId)).school.findUnique({
      where: { id: schoolId },
    });
  }

  /** Active-membership counts for the schools on one page. */
  async activeMemberCounts(
    userId: string,
    schoolIds: readonly string[],
  ): Promise<Map<string, number>> {
    if (schoolIds.length === 0) return new Map();
    const groups = await this.db
      .forTenant(this.ctx(userId))
      .schoolMembership.groupBy({
        by: ["schoolId"],
        where: { schoolId: { in: [...schoolIds] }, status: "active" },
        _count: { _all: true },
      });
    return new Map(groups.map((row) => [row.schoolId, row._count._all]));
  }

  /**
   * Optimistic status write (TRD §3.5): the UPDATE only matches the expected
   * version and an allowed source status; 0 rows means stale or illegal.
   */
  async updateSchoolStatus(
    userId: string,
    schoolId: string,
    version: number,
    fromStatuses: readonly SchoolStatus[],
    data: {
      readonly status: SchoolStatus;
      readonly suspendedAt?: Date | null;
      readonly suspendedReason?: string | null;
    },
  ): Promise<School | null> {
    return this.db.tenantTransaction(this.ctx(userId), async (tx) => {
      const result = await tx.school.updateMany({
        where: { id: schoolId, version, status: { in: [...fromStatuses] } },
        data: { ...data, version: { increment: 1 } },
      });
      if (result.count !== 1) return null;
      return tx.school.findUnique({ where: { id: schoolId } });
    });
  }

  /** Every member (any membership status) of one school — session revocation. */
  async schoolMemberUserIds(
    userId: string,
    schoolId: string,
  ): Promise<string[]> {
    const rows = await this.db
      .forTenant(this.ctx(userId))
      .schoolMembership.findMany({
        where: { schoolId },
        select: { userId: true },
      });
    return [...new Set(rows.map((row) => row.userId))];
  }

  /**
   * Revokes every live session of the given users (S-19). `auth_sessions` is a
   * global table without RLS (05_Schema §2.3), so the plain client is used.
   */
  async revokeSessionsForUsers(
    userIds: readonly string[],
    reason: string,
    at: Date,
  ): Promise<number> {
    if (userIds.length === 0) return 0;
    const result = await this.db.authSession.updateMany({
      where: { userId: { in: [...userIds] }, revokedAt: null },
      data: { revokedAt: at, revokedReason: reason },
    });
    return result.count;
  }

  async listUsers(
    userId: string,
    args: UserListArgs,
  ): Promise<{ readonly rows: PlatformUserRow[]; readonly total: number }> {
    const escaped =
      args.search === undefined ? undefined : escapeLike(args.search);
    const where: Prisma.UserWhereInput = {
      ...(args.status === undefined ? {} : { status: args.status }),
      ...(escaped === undefined
        ? {}
        : {
            OR: [
              { name: { contains: escaped, mode: "insensitive" } },
              { email: { contains: escaped, mode: "insensitive" } },
            ],
          }),
    };
    const client = this.db.forTenant(this.ctx(userId));
    const [total, rows] = await Promise.all([
      client.user.count({ where }),
      client.user.findMany({
        where,
        orderBy: userOrderBy(args.sortBy, args.sortOrder),
        skip: args.skip,
        take: args.take,
        select: {
          id: true,
          email: true,
          name: true,
          status: true,
          platformRole: true,
          emailVerifiedAt: true,
          lastLoginAt: true,
          createdAt: true,
        },
      }),
    ]);
    return { rows, total };
  }

  async membershipsForUsers(
    userId: string,
    userIds: readonly string[],
  ): Promise<PlatformMembershipRow[]> {
    if (userIds.length === 0) return [];
    const rows = await this.db
      .forTenant(this.ctx(userId))
      .schoolMembership.findMany({
        where: { userId: { in: [...userIds] } },
        include: { school: { select: { name: true } } },
        orderBy: { createdAt: "asc" },
      });
    return rows.map((row) => ({
      userId: row.userId,
      schoolId: row.schoolId,
      role: row.role,
      status: row.status,
      schoolName: row.school?.name ?? "",
    }));
  }

  async auditFeed(
    userId: string,
    args: AuditFeedArgs,
  ): Promise<PlatformAuditRow[]> {
    const filters: Prisma.AuditLogWhereInput = {};
    if (args.actorUserId !== undefined) filters.actorUserId = args.actorUserId;
    if (args.action !== undefined) filters.action = { startsWith: args.action };
    if (args.targetType !== undefined) filters.targetType = args.targetType;
    if (args.schoolId !== undefined) filters.schoolId = args.schoolId;
    if (args.from !== undefined || args.to !== undefined) {
      filters.createdAt = {
        ...(args.from !== undefined ? { gte: args.from } : {}),
        ...(args.to !== undefined ? { lte: args.to } : {}),
      };
    }
    const cursorWhere: Prisma.AuditLogWhereInput | null =
      args.cursor === null
        ? null
        : {
            OR: [
              { createdAt: { lt: args.cursor.createdAt } },
              { createdAt: args.cursor.createdAt, id: { lt: args.cursor.id } },
            ],
          };
    return this.db.forTenant(this.ctx(userId)).auditLog.findMany({
      where: cursorWhere === null ? filters : { AND: [filters, cursorWhere] },
      select: {
        id: true,
        schoolId: true,
        action: true,
        actorUserId: true,
        actorRole: true,
        targetType: true,
        targetId: true,
        summary: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: args.take,
    }) as Promise<PlatformAuditRow[]>;
  }

  async actorNames(
    userId: string,
    ids: readonly string[],
  ): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await this.db.forTenant(this.ctx(userId)).user.findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  async schoolNames(
    userId: string,
    ids: readonly string[],
  ): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await this.db.forTenant(this.ctx(userId)).school.findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((row) => [row.id, row.name]));
  }
}
