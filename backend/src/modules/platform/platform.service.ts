import { Inject, Injectable } from "@nestjs/common";
import type {
  AuditLogItem,
  AuthStatus,
  PlatformAuditLogFeed,
  PlatformAuditLogItem,
  PlatformAuditLogQuery,
  PlatformSchoolActionInput,
  PlatformSchoolItem,
  PlatformSchoolList,
  PlatformSchoolQuery,
  PlatformUserItem,
  PlatformUserList,
  PlatformUserQuery,
  SchoolStatus,
  SupportContext,
  SuspendPlatformSchoolInput,
} from "@sms/contracts";
import { AuditService } from "../../common/audit/audit.service.js";
import { AppError } from "../../common/errors/app-error.js";
import { validation } from "../../common/http/tenant-helpers.js";
import { decodeCursor, encodeCursor } from "../../common/pagination/cursor.js";
import {
  buildPageResult,
  paginationArgs,
} from "../../common/pagination/pagination.js";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import type { School } from "../../generated/prisma/client.js";
import { SessionService } from "../auth/session/session.service.js";
import {
  PlatformRepository,
  type PlatformAuditRow,
} from "./platform.repository.js";

const SUPER_ADMIN_ROLE = "super_admin";

const APPROVABLE_FROM: readonly SchoolStatus[] = ["pending", "suspended"];
const SUSPENDABLE_FROM: readonly SchoolStatus[] = ["pending", "active"];
const ARCHIVABLE_FROM: readonly SchoolStatus[] = [
  "pending",
  "active",
  "suspended",
];

function summaryObject(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

/**
 * Platform administration service (P14-01, US-070). Everything here runs for
 * a Super Admin only (PlatformAdminGuard) and reads cross-tenant data in
 * `platform_mode` (`platform_read` RLS policy — SELECT only). Status changes
 * are optimistic (version), revoke the school's sessions (S-19) and are
 * audited; support mode is a read-only, audited context (S-20).
 */
@Injectable()
export class PlatformService {
  constructor(
    @Inject(PlatformRepository) private readonly repo: PlatformRepository,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async toItem(
    userId: string,
    school: School,
    activeMembers: number,
  ): Promise<PlatformSchoolItem> {
    return {
      id: school.id,
      name: school.name,
      slug: school.slug,
      status: school.status,
      timezone: school.timezone,
      locale: school.locale === "en" ? "en" : "bn",
      currency: school.currency.trim(),
      createdAt: school.createdAt.toISOString(),
      suspendedAt: school.suspendedAt ? school.suspendedAt.toISOString() : null,
      suspendedReason: school.suspendedReason,
      activeMembers,
      version: school.version,
    };
  }

  async listSchools(
    userId: string,
    query: PlatformSchoolQuery,
  ): Promise<PlatformSchoolList> {
    const args = paginationArgs(query);
    const { rows, total } = await this.repo.listSchools(userId, {
      ...(query.search === undefined ? {} : { search: query.search }),
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.sortBy === undefined ? {} : { sortBy: query.sortBy }),
      sortOrder: query.sortOrder,
      skip: args.skip,
      take: args.take,
    });
    const counts = await this.repo.activeMemberCounts(
      userId,
      rows.map((row) => row.id),
    );
    const items = await Promise.all(
      rows.map((row) => this.toItem(userId, row, counts.get(row.id) ?? 0)),
    );
    return buildPageResult(items, total, query);
  }

  private async loadSchool(userId: string, schoolId: string): Promise<School> {
    const school = await this.repo.findSchool(userId, schoolId);
    if (school === null) throw new AppError("NOT_FOUND");
    return school;
  }

  private async auditedTransition(
    userId: string,
    schoolId: string,
    version: number,
    from: readonly SchoolStatus[],
    data: {
      readonly status: SchoolStatus;
      readonly suspendedAt?: Date | null;
      readonly suspendedReason?: string | null;
    },
  ): Promise<School> {
    const existing = await this.loadSchool(userId, schoolId);
    if (!from.includes(existing.status)) {
      throw new AppError(
        "CONFLICT",
        `A ${existing.status} school cannot be moved to ${data.status}.`,
      );
    }
    if (existing.version !== version) {
      throw new AppError(
        "CONFLICT",
        "This school was changed by someone else — reload and try again.",
      );
    }
    const updated = await this.repo.updateSchoolStatus(
      userId,
      schoolId,
      version,
      from,
      data,
    );
    if (updated === null) {
      throw new AppError(
        "CONFLICT",
        "This school was changed by someone else — reload and try again.",
      );
    }
    return updated;
  }

  private async itemFor(
    userId: string,
    school: School,
  ): Promise<PlatformSchoolItem> {
    const counts = await this.repo.activeMemberCounts(userId, [school.id]);
    return this.toItem(userId, school, counts.get(school.id) ?? 0);
  }

  /** Approve a pending school — or reactivate a suspended one. */
  async approveSchool(
    userId: string,
    schoolId: string,
    input: PlatformSchoolActionInput,
  ): Promise<PlatformSchoolItem> {
    const before = await this.loadSchool(userId, schoolId);
    const updated = await this.auditedTransition(
      userId,
      schoolId,
      input.version,
      APPROVABLE_FROM,
      { status: "active", suspendedAt: null, suspendedReason: null },
    );
    await this.audit.record({
      action: "platform.school_approved",
      schoolId,
      actorUserId: userId,
      actorRole: SUPER_ADMIN_ROLE,
      targetType: "school",
      targetId: schoolId,
      summary: { from: before.status, to: updated.status },
    });
    return this.itemFor(userId, updated);
  }

  /** Suspend a school with a reason; every session of its members is revoked. */
  async suspendSchool(
    userId: string,
    schoolId: string,
    input: SuspendPlatformSchoolInput,
  ): Promise<PlatformSchoolItem> {
    const before = await this.loadSchool(userId, schoolId);
    const updated = await this.auditedTransition(
      userId,
      schoolId,
      input.version,
      SUSPENDABLE_FROM,
      {
        status: "suspended",
        suspendedAt: new Date(),
        suspendedReason: input.reason,
      },
    );
    const revokedSessions = await this.revokeSchoolSessions(userId, schoolId);
    await this.audit.record({
      action: "platform.school_suspended",
      schoolId,
      actorUserId: userId,
      actorRole: SUPER_ADMIN_ROLE,
      targetType: "school",
      targetId: schoolId,
      summary: {
        from: before.status,
        reason: input.reason,
        revokedSessions,
      },
    });
    return this.itemFor(userId, updated);
  }

  /** Archive a school (terminal in the MVP); sessions are revoked as well. */
  async archiveSchool(
    userId: string,
    schoolId: string,
    input: PlatformSchoolActionInput,
  ): Promise<PlatformSchoolItem> {
    const before = await this.loadSchool(userId, schoolId);
    const updated = await this.auditedTransition(
      userId,
      schoolId,
      input.version,
      ARCHIVABLE_FROM,
      { status: "archived" },
    );
    const revokedSessions = await this.revokeSchoolSessions(userId, schoolId);
    await this.audit.record({
      action: "platform.school_archived",
      schoolId,
      actorUserId: userId,
      actorRole: SUPER_ADMIN_ROLE,
      targetType: "school",
      targetId: schoolId,
      summary: {
        from: before.status,
        revokedSessions,
      },
    });
    return this.itemFor(userId, updated);
  }

  private async revokeSchoolSessions(
    userId: string,
    schoolId: string,
  ): Promise<number> {
    const userIds = await this.repo.schoolMemberUserIds(userId, schoolId);
    return this.repo.revokeSessionsForUsers(
      userIds,
      "school_suspended",
      new Date(),
    );
  }

  async searchUsers(
    userId: string,
    query: PlatformUserQuery,
  ): Promise<PlatformUserList> {
    const args = paginationArgs(query);
    const { rows, total } = await this.repo.listUsers(userId, {
      ...(query.search === undefined ? {} : { search: query.search }),
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.sortBy === undefined ? {} : { sortBy: query.sortBy }),
      sortOrder: query.sortOrder,
      skip: args.skip,
      take: args.take,
    });
    const memberships = await this.repo.membershipsForUsers(
      userId,
      rows.map((row) => row.id),
    );
    const items: PlatformUserItem[] = rows.map((row) => ({
      id: row.id,
      email: row.email,
      name: row.name,
      status: row.status === "disabled" ? "disabled" : "active",
      platformRole: row.platformRole === "super_admin" ? "super_admin" : "none",
      emailVerified: row.emailVerifiedAt !== null,
      lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      memberships: memberships
        .filter((membership) => membership.userId === row.id)
        .map((membership) => ({
          schoolId: membership.schoolId,
          schoolName: membership.schoolName,
          role:
            membership.role === "teacher" || membership.role === "accountant"
              ? membership.role
              : ("school_admin" as const),
          status:
            membership.status === "suspended" || membership.status === "removed"
              ? membership.status
              : ("active" as const),
        })),
    }));
    // Cross-tenant user lookup is a platform-staff read: recorded (no values).
    await this.audit.record({
      action: "platform.users_viewed",
      actorUserId: userId,
      actorRole: SUPER_ADMIN_ROLE,
      targetType: "user",
      summary: {
        search: query.search !== undefined,
        status: query.status !== undefined,
        page: query.page,
        resultCount: items.length,
      },
    });
    return buildPageResult(items, total, query);
  }

  /** Cross-tenant audit feed (cursor), every access itself audited. */
  async auditFeed(
    userId: string,
    query: PlatformAuditLogQuery,
  ): Promise<PlatformAuditLogFeed> {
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
    const rows = await this.repo.auditFeed(userId, {
      cursor,
      take: query.limit + 1,
      ...(query.actorUserId === undefined
        ? {}
        : { actorUserId: query.actorUserId }),
      ...(query.action === undefined ? {} : { action: query.action }),
      ...(query.targetType === undefined
        ? {}
        : { targetType: query.targetType }),
      ...(query.schoolId === undefined ? {} : { schoolId: query.schoolId }),
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
    });
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const names = await this.repo.actorNames(
      userId,
      page
        .map((row) => row.actorUserId)
        .filter((id): id is string => id !== null),
    );
    const schools = await this.repo.schoolNames(
      userId,
      page.map((row) => row.schoolId).filter((id): id is string => id !== null),
    );
    const items: PlatformAuditLogItem[] = page.map((row) => ({
      ...this.toAuditItem(row, names),
      schoolId: row.schoolId,
      schoolName:
        row.schoolId === null ? null : (schools.get(row.schoolId) ?? null),
    }));
    const last = page[page.length - 1];
    const nextCursor =
      hasMore && last !== undefined
        ? encodeCursor(
            { createdAt: last.createdAt.toISOString(), id: last.id },
            this.config.CURSOR_HMAC_SECRET,
          )
        : null;
    await this.audit.record({
      action: "platform.audit_logs_viewed",
      actorUserId: userId,
      actorRole: SUPER_ADMIN_ROLE,
      targetType: "audit_log",
      summary: {
        limit: query.limit,
        cursor: query.cursor !== undefined,
        schoolId: query.schoolId !== undefined,
        action: query.action !== undefined,
        targetType: query.targetType !== undefined,
        actorUserId: query.actorUserId !== undefined,
        from: from !== undefined,
        to: to !== undefined,
        resultCount: items.length,
      },
    });
    return { items, nextCursor };
  }

  private toAuditItem(
    row: PlatformAuditRow,
    names: Map<string, string>,
  ): AuditLogItem {
    return {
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
    };
  }

  /**
   * `POST /platform/schools/:id/support` (AppFlow §5.12): the current session
   * enters read-only support mode for the school. The target id is stored on
   * the session — never taken from later request input (S-03/S-20).
   */
  async startSupport(
    userId: string,
    sessionId: string,
    schoolId: string,
  ): Promise<SupportContext> {
    const school = await this.loadSchool(userId, schoolId);
    await this.sessions.setSupportSchool(sessionId, school.id);
    await this.audit.record({
      action: "platform.support_started",
      schoolId: school.id,
      actorUserId: userId,
      actorRole: SUPER_ADMIN_ROLE,
      targetType: "school",
      targetId: school.id,
    });
    return { schoolId: school.id, schoolName: school.name };
  }

  /** `DELETE /platform/support`: leaves support mode (audited when it was on). */
  async stopSupport(userId: string, sessionId: string): Promise<AuthStatus> {
    const session = await this.sessions.findSessionById(sessionId);
    const supportSchoolId = session?.supportSchoolId ?? null;
    await this.sessions.setSupportSchool(sessionId, null);
    if (supportSchoolId !== null) {
      await this.audit.record({
        action: "platform.support_ended",
        schoolId: supportSchoolId,
        actorUserId: userId,
        actorRole: SUPER_ADMIN_ROLE,
        targetType: "school",
        targetId: supportSchoolId,
      });
    }
    return { status: "ok" };
  }
}
