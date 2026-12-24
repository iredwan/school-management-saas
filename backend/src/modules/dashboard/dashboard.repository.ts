import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import { outstandingDuesTotal } from "../../database/tenant-raw.js";
import type { Prisma } from "../../generated/prisma/client.js";

export interface ActivityRow {
  id: string;
  action: string;
  actorUserId: string | null;
  actorRole: string | null;
  targetType: string | null;
  targetId: string | null;
  summary: Prisma.JsonValue;
  createdAt: Date;
}

export interface ActivityFeedArgs {
  readonly cursor: { readonly createdAt: Date; readonly id: string } | null;
  readonly take: number;
  /** Non-admins only see their own actions (P12-04 scope rule). */
  readonly actorUserId?: string | undefined;
  readonly action?: string | undefined;
  readonly targetType?: string | undefined;
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
}

/**
 * Dashboard & audit feeds (P12-03/P12-04). Tenant-scoped Prisma client only;
 * the aggregate outstanding total reads the RLS-protected view via
 * tenant-raw.ts inside one tenant transaction.
 */
@Injectable()
export class DashboardRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  async schoolTimezone(ctx: TenantCtx, schoolId: string): Promise<string> {
    const row = await this.db.forTenant(ctx).school.findUnique({
      where: { id: schoolId },
      select: { timezone: true },
    });
    return row?.timezone ?? "Asia/Dhaka";
  }

  countActiveStudents(ctx: TenantCtx): Promise<number> {
    return this.db.forTenant(ctx).student.count({
      where: { status: "active", deletedAt: null },
    });
  }

  async attendanceForDate(
    ctx: TenantCtx,
    date: Date,
  ): Promise<{
    sessions: number;
    present: number;
    absent: number;
    late: number;
    excused: number;
  }> {
    const client = this.db.forTenant(ctx);
    const sessions = await client.attendanceSession.findMany({
      where: { sessionDate: date, status: { not: "cancelled" } },
      select: { id: true },
    });
    const sessionIds = sessions.map((row) => row.id);
    if (sessionIds.length === 0) {
      return { sessions: 0, present: 0, absent: 0, late: 0, excused: 0 };
    }
    const grouped = await client.attendanceRecord.groupBy({
      by: ["status"],
      where: { sessionId: { in: sessionIds } },
      _count: { _all: true },
    });
    const counts = { present: 0, absent: 0, late: 0, excused: 0 };
    for (const row of grouped) {
      counts[row.status] = row._count._all;
    }
    return { sessions: sessions.length, ...counts };
  }

  unverifiedPaymentsCount(ctx: TenantCtx): Promise<number> {
    return this.db.forTenant(ctx).payment.count({
      where: { status: "recorded" },
    });
  }

  outstandingTotal(ctx: TenantCtx): Promise<string> {
    return this.db.tenantTransaction(ctx, (tx) => outstandingDuesTotal(tx));
  }

  upcomingExams(
    ctx: TenantCtx,
    fromDate: Date,
    classIds?: readonly string[],
  ): Promise<
    Array<{
      id: string;
      name: string;
      classId: string;
      startsOn: Date;
      status: string;
      class: { name: string };
    }>
  > {
    return this.db.forTenant(ctx).exam.findMany({
      where: {
        startsOn: { gte: fromDate },
        status: { not: "published" },
        ...(classIds !== undefined ? { classId: { in: [...classIds] } } : {}),
      },
      select: {
        id: true,
        name: true,
        classId: true,
        startsOn: true,
        status: true,
        class: { select: { name: true } },
      },
      orderBy: { startsOn: "asc" },
      take: 5,
    });
  }

  async activityFeed(
    ctx: TenantCtx,
    args: ActivityFeedArgs,
  ): Promise<ActivityRow[]> {
    const filters: Prisma.AuditLogWhereInput = {};
    if (args.actorUserId !== undefined) {
      filters.actorUserId = args.actorUserId;
    }
    if (args.action !== undefined) {
      filters.action = { startsWith: args.action };
    }
    if (args.targetType !== undefined) {
      filters.targetType = args.targetType;
    }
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
    return this.db.forTenant(ctx).auditLog.findMany({
      where: cursorWhere === null ? filters : { AND: [filters, cursorWhere] },
      select: {
        id: true,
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
    });
  }

  async actorNames(
    ctx: TenantCtx,
    ids: readonly string[],
  ): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await this.db.forTenant(ctx).user.findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  /** Teacher's actively assigned class ids (upcoming-exam scope). */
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
}
