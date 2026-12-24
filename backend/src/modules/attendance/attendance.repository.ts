import { Inject, Injectable } from "@nestjs/common";
import type { AttendanceSessionListQuery } from "@sms/contracts";
import {
  escapeLike,
  paginationArgs,
} from "../../common/pagination/pagination.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import type { Prisma } from "../../generated/prisma/client.js";

/**
 * A teacher assignment scope used to restrict what the teacher role may see
 * and take (US-022: teachers only see what they teach). `sectionId: null`
 * means the assignment covers the whole class.
 */
export interface AssignmentScope {
  readonly academicYearId: string;
  readonly classId: string;
  readonly sectionId: string | null;
  readonly subjectId: string | null;
}

export const SESSION_INCLUDE = {
  academicYear: { select: { name: true } },
  class: { select: { name: true } },
  section: { select: { name: true } },
  subject: { select: { name: true } },
  takenBy: { select: { name: true } },
  finalizedBy: { select: { name: true } },
} as const;

export type SessionRow = Prisma.AttendanceSessionGetPayload<{
  include: typeof SESSION_INCLUDE;
}>;

export interface RosterRow {
  readonly studentId: string;
  readonly studentCode: string;
  readonly fullName: string;
  readonly rollNo: number | null;
  readonly enrollmentId: string;
}

export interface RecordRow {
  readonly studentId: string;
  readonly status: Prisma.AttendanceRecordGetPayload<object>["status"];
  readonly note: string | null;
}

export interface SummarySessionRow {
  readonly id: string;
  readonly status: Prisma.AttendanceSessionGetPayload<object>["status"];
  readonly classId: string;
  readonly className: string;
  readonly sectionId: string;
  readonly sectionName: string;
  readonly sessionDate: Date;
}

export interface SummaryRecordRow {
  readonly sessionId: string;
  readonly sessionStatus: Prisma.AttendanceSessionGetPayload<object>["status"];
  readonly status: Prisma.AttendanceRecordGetPayload<object>["status"];
  readonly studentId: string;
  readonly studentCode: string;
  readonly fullName: string;
  readonly className: string;
  readonly sectionName: string;
}

export interface SessionSlot {
  readonly schoolId: string;
  readonly sectionId: string;
  readonly sessionDate: Date;
  readonly periodNo: number | null;
  readonly subjectId: string | null;
}

/**
 * Attendance repository (P9-02, 05_Schema §3.6). Tenant-scoped Prisma client
 * only — RLS is the authoritative boundary.
 */
@Injectable()
export class AttendanceRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  // -------------------------------------------------------------------------
  // Lookups
  // -------------------------------------------------------------------------

  findCurrentAcademicYear(
    ctx: TenantCtx,
  ): Promise<{ id: string; name: string } | null> {
    return this.db.forTenant(ctx).academicYear.findFirst({
      where: { isCurrent: true },
      select: { id: true, name: true },
      orderBy: { startsOn: "desc" },
    });
  }

  findAcademicYear(ctx: TenantCtx, id: string): Promise<{ id: string } | null> {
    return this.db
      .forTenant(ctx)
      .academicYear.findUnique({ where: { id }, select: { id: true } });
  }

  findClass(ctx: TenantCtx, id: string): Promise<{ id: string } | null> {
    return this.db
      .forTenant(ctx)
      .class.findUnique({ where: { id }, select: { id: true } });
  }

  findSection(
    ctx: TenantCtx,
    id: string,
  ): Promise<{ id: string; classId: string } | null> {
    return this.db.forTenant(ctx).section.findUnique({
      where: { id },
      select: { id: true, classId: true },
    });
  }

  findSubject(ctx: TenantCtx, id: string): Promise<{ id: string } | null> {
    return this.db
      .forTenant(ctx)
      .subject.findUnique({ where: { id }, select: { id: true } });
  }

  settings(
    ctx: TenantCtx,
    schoolId: string,
  ): Promise<{
    attendanceEditWindowHours: number;
    cancelledSessionsCountInPercentage: boolean;
  } | null> {
    return this.db.forTenant(ctx).schoolSetting.findUnique({
      where: { schoolId },
      select: {
        attendanceEditWindowHours: true,
        cancelledSessionsCountInPercentage: true,
      },
    });
  }

  /** Active assignment scopes of the teacher profile linked to one account. */
  async listTeacherScopes(
    ctx: TenantCtx,
    userId: string,
  ): Promise<AssignmentScope[]> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const teacher = await tx.teacher.findFirst({
        where: { userId, deletedAt: null },
        select: { id: true },
      });
      if (teacher === null) return [];
      return tx.teacherAssignment.findMany({
        where: { teacherId: teacher.id, isActive: true },
        select: {
          academicYearId: true,
          classId: true,
          sectionId: true,
          subjectId: true,
        },
      });
    });
  }

  // -------------------------------------------------------------------------
  // Sessions
  // -------------------------------------------------------------------------

  findSessionBySlot(ctx: TenantCtx, slot: SessionSlot): Promise<SessionRow | null> {
    return this.db.forTenant(ctx).attendanceSession.findFirst({
      where: {
        schoolId: slot.schoolId,
        sectionId: slot.sectionId,
        sessionDate: slot.sessionDate,
        periodNo: slot.periodNo,
        subjectId: slot.subjectId,
      },
      include: SESSION_INCLUDE,
    });
  }

  createSession(
    ctx: TenantCtx,
    data: Prisma.AttendanceSessionUncheckedCreateInput,
  ): Promise<SessionRow> {
    return this.db
      .forTenant(ctx)
      .attendanceSession.create({ data, include: SESSION_INCLUDE });
  }

  findSession(ctx: TenantCtx, id: string): Promise<SessionRow | null> {
    return this.db
      .forTenant(ctx)
      .attendanceSession.findUnique({ where: { id }, include: SESSION_INCLUDE });
  }

  async listSessions(
    ctx: TenantCtx,
    schoolId: string,
    query: AttendanceSessionListQuery,
    scopes: readonly AssignmentScope[] | null,
  ): Promise<{ rows: SessionRow[]; total: number }> {
    if (scopes !== null && scopes.length === 0) return { rows: [], total: 0 };

    const and: Prisma.AttendanceSessionWhereInput[] = [{ schoolId }];
    if (query.academicYearId !== undefined) {
      and.push({ academicYearId: query.academicYearId });
    }
    if (query.classId !== undefined) and.push({ classId: query.classId });
    if (query.sectionId !== undefined) and.push({ sectionId: query.sectionId });
    if (query.subjectId !== undefined) and.push({ subjectId: query.subjectId });
    if (query.status !== undefined) and.push({ status: query.status });
    if (query.dateFrom !== undefined) {
      and.push({ sessionDate: { gte: new Date(`${query.dateFrom}T00:00:00.000Z`) } });
    }
    if (query.dateTo !== undefined) {
      and.push({ sessionDate: { lte: new Date(`${query.dateTo}T00:00:00.000Z`) } });
    }
    if (scopes !== null) {
      and.push({
        OR: scopes.map((scope) => ({
          academicYearId: scope.academicYearId,
          classId: scope.classId,
          ...(scope.sectionId === null ? {} : { sectionId: scope.sectionId }),
        })),
      });
    }
    if (query.search !== undefined) {
      const escaped = escapeLike(query.search);
      and.push({
        OR: [
          { class: { name: { contains: escaped, mode: "insensitive" } } },
          { section: { name: { contains: escaped, mode: "insensitive" } } },
          { subject: { name: { contains: escaped, mode: "insensitive" } } },
        ],
      });
    }

    const where: Prisma.AttendanceSessionWhereInput = { AND: and };
    const args = paginationArgs(query);
    const orderField = query.sortBy === "createdAt" ? "createdAt" : "sessionDate";
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.attendanceSession.count({ where }),
        tx.attendanceSession.findMany({
          where,
          include: SESSION_INCLUDE,
          orderBy: [{ [orderField]: query.sortOrder }, { id: query.sortOrder }],
          skip: args.skip,
          take: args.take,
        }),
      ]);
      return { rows, total };
    });
  }

  /** Record counts of the given sessions grouped by status. */
  async recordCounts(
    ctx: TenantCtx,
    sessionIds: readonly string[],
  ): Promise<Map<string, Record<string, number>>> {
    const result = new Map<string, Record<string, number>>();
    if (sessionIds.length === 0) return result;
    const rows = await this.db.forTenant(ctx).attendanceRecord.groupBy({
      by: ["sessionId", "status"],
      where: { sessionId: { in: [...sessionIds] } },
      _count: { _all: true },
    });
    for (const row of rows) {
      const entry = result.get(row.sessionId) ?? {};
      entry[row.status] = row._count._all;
      result.set(row.sessionId, entry);
    }
    return result;
  }

  /**
   * Active roster of a section for the year: students with an active
   * enrollment in that section (05_Schema §3.6 the record must match the
   * session's section).
   */
  async listRoster(
    ctx: TenantCtx,
    filter: {
      academicYearId: string;
      classId: string;
      sectionId: string;
    },
  ): Promise<RosterRow[]> {
    const rows = await this.db.forTenant(ctx).studentEnrollment.findMany({
      where: {
        academicYearId: filter.academicYearId,
        classId: filter.classId,
        sectionId: filter.sectionId,
        status: "active",
        student: { deletedAt: null },
      },
      select: {
        id: true,
        rollNo: true,
        studentId: true,
        student: { select: { studentCode: true, fullName: true } },
      },
      orderBy: [{ rollNo: "asc" }, { student: { fullName: "asc" } }],
    });
    return rows.map((row) => ({
      studentId: row.studentId,
      studentCode: row.student.studentCode,
      fullName: row.student.fullName,
      rollNo: row.rollNo,
      enrollmentId: row.id,
    }));
  }

  listRecords(ctx: TenantCtx, sessionId: string): Promise<RecordRow[]> {
    return this.db.forTenant(ctx).attendanceRecord.findMany({
      where: { sessionId },
      select: { studentId: true, status: true, note: true },
    });
  }

  async upsertRecords(
    ctx: TenantCtx,
    schoolId: string,
    sessionId: string,
    markedById: string,
    records: readonly {
      studentId: string;
      enrollmentId: string;
      status: "present" | "absent" | "late" | "excused";
      note: string | null;
    }[],
  ): Promise<void> {
    await this.db.tenantTransaction(ctx, async (tx) => {
      for (const record of records) {
        await tx.attendanceRecord.upsert({
          where: {
            schoolId_sessionId_studentId: {
              schoolId,
              sessionId,
              studentId: record.studentId,
            },
          },
          create: {
            schoolId,
            sessionId,
            studentId: record.studentId,
            enrollmentId: record.enrollmentId,
            status: record.status,
            note: record.note,
            markedById,
          },
          update: {
            enrollmentId: record.enrollmentId,
            status: record.status,
            note: record.note,
            markedById,
          },
        });
      }
      await tx.attendanceSession.update({
        where: { id: sessionId },
        data: { version: { increment: 1 } },
      });
    });
  }

  async finalizeSession(
    ctx: TenantCtx,
    id: string,
    userId: string,
  ): Promise<SessionRow | null> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const session = await tx.attendanceSession.findUnique({ where: { id } });
      if (session === null) return null;
      return tx.attendanceSession.update({
        where: { id },
        data: {
          status: "finalized",
          finalizedAt: new Date(),
          finalizedById: userId,
          version: { increment: 1 },
        },
        include: SESSION_INCLUDE,
      });
    });
  }

  async reopenSession(
    ctx: TenantCtx,
    id: string,
    reason: string,
  ): Promise<SessionRow | null> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const session = await tx.attendanceSession.findUnique({ where: { id } });
      if (session === null) return null;
      return tx.attendanceSession.update({
        where: { id },
        data: {
          status: "draft",
          reopenedReason: reason,
          finalizedAt: null,
          finalizedById: null,
          version: { increment: 1 },
        },
        include: SESSION_INCLUDE,
      });
    });
  }

  // -------------------------------------------------------------------------
  // Summary source rows (P9-03)
  // -------------------------------------------------------------------------

  async summarySessions(
    ctx: TenantCtx,
    schoolId: string,
    filter: {
      dateFrom: Date;
      dateTo: Date;
      academicYearId?: string;
      classId?: string;
      sectionId?: string;
      scopes: readonly AssignmentScope[] | null;
    },
  ): Promise<SummarySessionRow[]> {
    const and: Prisma.AttendanceSessionWhereInput[] = [
      { schoolId },
      { sessionDate: { gte: filter.dateFrom, lte: filter.dateTo } },
    ];
    if (filter.academicYearId !== undefined) {
      and.push({ academicYearId: filter.academicYearId });
    }
    if (filter.classId !== undefined) and.push({ classId: filter.classId });
    if (filter.sectionId !== undefined) and.push({ sectionId: filter.sectionId });
    if (filter.scopes !== null) {
      and.push({
        OR: filter.scopes.map((scope) => ({
          academicYearId: scope.academicYearId,
          classId: scope.classId,
          ...(scope.sectionId === null ? {} : { sectionId: scope.sectionId }),
        })),
      });
    }
    const rows = await this.db.forTenant(ctx).attendanceSession.findMany({
      where: { AND: and },
      select: {
        id: true,
        status: true,
        classId: true,
        sectionId: true,
        sessionDate: true,
        class: { select: { name: true } },
        section: { select: { name: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      classId: row.classId,
      className: row.class.name,
      sectionId: row.sectionId,
      sectionName: row.section.name,
      sessionDate: row.sessionDate,
    }));
  }

  async summaryRecords(
    ctx: TenantCtx,
    sessionIds: readonly string[],
  ): Promise<SummaryRecordRow[]> {
    if (sessionIds.length === 0) return [];
    const rows = await this.db.forTenant(ctx).attendanceRecord.findMany({
      where: { sessionId: { in: [...sessionIds] } },
      select: {
        sessionId: true,
        status: true,
        studentId: true,
        session: {
          select: {
            status: true,
            class: { select: { name: true } },
            section: { select: { name: true } },
          },
        },
        student: { select: { studentCode: true, fullName: true } },
      },
    });
    return rows.map((row) => ({
      sessionId: row.sessionId,
      sessionStatus: row.session.status,
      status: row.status,
      studentId: row.studentId,
      studentCode: row.student.studentCode,
      fullName: row.student.fullName,
      className: row.session.class.name,
      sectionName: row.session.section.name,
    }));
  }
}
