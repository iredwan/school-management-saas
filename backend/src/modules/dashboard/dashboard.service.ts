import { Inject, Injectable } from "@nestjs/common";
import type {
  AuditLogFeed,
  AuditLogQuery,
  DashboardActivity,
  DashboardActivityItem,
  DashboardActivityQuery,
  DashboardSummary,
  Role,
} from "@sms/contracts";
import { hasPermission } from "@sms/contracts/permissions";
import { validation } from "../../common/http/tenant-helpers.js";
import { AuditService } from "../../common/audit/audit.service.js";
import { decodeCursor, encodeCursor } from "../../common/pagination/cursor.js";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import {
  DashboardRepository,
  type ActivityRow,
} from "./dashboard.repository.js";

export interface DashboardCaller {
  readonly userId: string;
  readonly role?: Role | undefined;
}

function dateInTimezone(now: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

function percentage(attended: number, total: number): string | null {
  if (total <= 0) return null;
  return ((attended * 10000) / total / 100).toFixed(2);
}

function summaryObject(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

/**
 * Dashboard aggregates and the audit/activity cursor feeds (P12-03/P12-04,
 * AppFlow §5.1). Cards are role-aware: teachers never receive finance numbers.
 */
@Injectable()
export class DashboardService {
  constructor(
    @Inject(DashboardRepository)
    private readonly repo: DashboardRepository,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async summary(
    ctx: TenantCtx,
    schoolId: string,
    caller: DashboardCaller,
  ): Promise<DashboardSummary> {
    const role = caller.role;
    if (role === undefined || role === "super_admin") {
      return {
        studentsActive: null,
        attendanceToday: null,
        finance: null,
        upcomingExams: null,
      };
    }
    const now = new Date();
    const canStudents = hasPermission(role, "students.read");
    const canAttendance = hasPermission(role, "attendance.read");
    const canFinance =
      role !== "teacher" && hasPermission(role, "fees.invoices.manage");
    const canExams =
      hasPermission(role, "exams.manage") || hasPermission(role, "marks.enter");

    const timezone = await this.repo.schoolTimezone(ctx, schoolId);
    const today = dateInTimezone(now, timezone);
    const todayDate = new Date(`${today}T00:00:00.000Z`);

    const [studentsActive, attendance, finance, upcomingExams] =
      await Promise.all([
        canStudents ? this.repo.countActiveStudents(ctx) : null,
        canAttendance
          ? this.repo.attendanceForDate(ctx, todayDate).then((counts) => {
              const total =
                counts.present + counts.absent + counts.late + counts.excused;
              return {
                date: today,
                sessions: counts.sessions,
                total,
                present: counts.present,
                absent: counts.absent,
                late: counts.late,
                excused: counts.excused,
                percentage: percentage(counts.present + counts.late, total),
              };
            })
          : null,
        canFinance
          ? Promise.all([
              this.repo.outstandingTotal(ctx),
              this.repo.unverifiedPaymentsCount(ctx),
            ]).then(([outstandingTotal, unverifiedPayments]) => ({
              outstandingTotal,
              unverifiedPayments,
            }))
          : null,
        canExams
          ? (role === "teacher"
              ? this.repo.activeClassIdsForUser(ctx, caller.userId)
              : Promise.resolve(undefined)
            ).then((classIds) =>
              this.repo.upcomingExams(ctx, todayDate, classIds).then((rows) =>
                rows.map((row) => ({
                  id: row.id,
                  name: row.name,
                  classId: row.classId,
                  className: row.class.name,
                  startsOn: row.startsOn.toISOString().slice(0, 10),
                  status: row.status,
                })),
              ),
            )
          : null,
      ]);

    return {
      studentsActive,
      attendanceToday: attendance,
      finance,
      upcomingExams,
    };
  }

  async activity(
    ctx: TenantCtx,
    caller: DashboardCaller,
    query: DashboardActivityQuery,
  ): Promise<DashboardActivity> {
    const role = caller.role;
    const canAudit = role !== undefined && hasPermission(role, "audit.read");
    const cursor =
      query.cursor === undefined
        ? null
        : (() => {
            const decoded = decodeCursor(
              query.cursor,
              this.config.CURSOR_HMAC_SECRET,
            );
            return { createdAt: new Date(decoded.createdAt), id: decoded.id };
          })();
    const rows = await this.repo.activityFeed(ctx, {
      cursor,
      take: query.limit + 1,
      ...(canAudit ? {} : { actorUserId: caller.userId }),
    });
    return this.toFeed(ctx, rows, query.limit);
  }

  async auditLogs(
    ctx: TenantCtx,
    caller: DashboardCaller,
    query: AuditLogQuery,
  ): Promise<AuditLogFeed> {
    const from = query.from === undefined ? undefined : new Date(query.from);
    const to = query.to === undefined ? undefined : new Date(query.to);
    if (
      from !== undefined &&
      to !== undefined &&
      from.getTime() > to.getTime()
    ) {
      throw validation({
        from: "The start of the range must be before the end.",
      });
    }
    const role = caller.role;
    const canAudit = role !== undefined && hasPermission(role, "audit.read");
    const cursor =
      query.cursor === undefined
        ? null
        : (() => {
            const decoded = decodeCursor(
              query.cursor,
              this.config.CURSOR_HMAC_SECRET,
            );
            return { createdAt: new Date(decoded.createdAt), id: decoded.id };
          })();
    const rows = await this.repo.activityFeed(ctx, {
      cursor,
      take: query.limit + 1,
      // Non-admin readers are confined to their own actions (P12-04 scope).
      ...(canAudit
        ? {
            ...(query.actorUserId !== undefined
              ? { actorUserId: query.actorUserId }
              : {}),
          }
        : { actorUserId: caller.userId }),
      ...(query.action !== undefined ? { action: query.action } : {}),
      ...(query.targetType !== undefined
        ? { targetType: query.targetType }
        : {}),
      ...(from !== undefined ? { from } : {}),
      ...(to !== undefined ? { to } : {}),
    });
    const feed = await this.toFeed(ctx, rows, query.limit);
    // Sensitive audit-log access is itself audited (P12-04, TRD §3.5).
    await this.audit.record({
      action: "audit_logs.viewed",
      targetType: "audit_log",
      summary: {
        limit: query.limit,
        cursor: query.cursor !== undefined,
        actorUserId: query.actorUserId !== undefined,
        action: query.action !== undefined,
        targetType: query.targetType !== undefined,
        from: from !== undefined,
        to: to !== undefined,
        resultCount: feed.items.length,
      },
    });
    return feed;
  }

  private async toFeed(
    ctx: TenantCtx,
    rows: readonly ActivityRow[],
    limit: number,
  ): Promise<DashboardActivity> {
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const names = await this.repo.actorNames(
      ctx,
      page
        .map((row) => row.actorUserId)
        .filter((id): id is string => id !== null),
    );
    const items: DashboardActivityItem[] = page.map((row) => ({
      id: row.id,
      action: row.action,
      actorUserId: row.actorUserId,
      actorName:
        row.actorUserId === null ? null : (names.get(row.actorUserId) ?? null),
      actorRole: row.actorRole,
      targetType: row.targetType,
      targetId: row.targetId,
      summary: summaryObject(row.summary),
      createdAt: row.createdAt.toISOString(),
    }));
    const last = page[page.length - 1];
    const nextCursor =
      hasMore && last !== undefined
        ? encodeCursor(
            { createdAt: last.createdAt.toISOString(), id: last.id },
            this.config.CURSOR_HMAC_SECRET,
          )
        : null;
    return { items, nextCursor };
  }
}
