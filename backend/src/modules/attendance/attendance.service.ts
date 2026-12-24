import { Inject, Injectable } from "@nestjs/common";
import type {
  AttendanceCounts,
  AttendanceRosterEntry,
  AttendanceSession,
  AttendanceSessionDetail,
  AttendanceSessionList,
  AttendanceSessionListQuery,
  AttendanceSummary,
  AttendanceSummaryQuery,
  AttendanceSummaryCounts,
  BulkUpsertRecordsInput,
  OpenAttendanceSessionInput,
  ReopenAttendanceSessionInput,
  Role,
} from "@sms/contracts";
import { AuditService } from "../../common/audit/audit.service.js";
import {
  isForeignKeyViolation,
  uniqueIndex,
} from "../../common/database/prisma-errors.js";
import { AppError } from "../../common/errors/app-error.js";
import {
  conflict,
  dateOnly,
  validation,
} from "../../common/http/tenant-helpers.js";
import { buildPageResult } from "../../common/pagination/pagination.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import {
  AttendanceRepository,
  type AssignmentScope,
  type RecordRow,
  type RosterRow,
  type SessionRow,
} from "./attendance.repository.js";
import {
  attendancePercentage,
  summarizeGrouped,
  summarizeRecords,
  type SummaryOptions,
} from "./attendance-summary.js";

const HOUR_MS = 60 * 60 * 1000;

export interface AttendanceCaller {
  readonly userId: string;
  readonly role: Role | undefined;
}

export function editWindowEndsAt(
  finalizedAt: Date | null,
  windowHours: number,
): Date | null {
  if (finalizedAt === null) return null;
  return new Date(finalizedAt.getTime() + windowHours * HOUR_MS);
}

/** Within the D-5 edit window counted from `finalized_at` (inclusive). */
export function withinEditWindow(
  finalizedAt: Date | null,
  windowHours: number,
  now: Date,
): boolean {
  if (finalizedAt === null) return false;
  return now.getTime() <= editWindowEndsAt(finalizedAt, windowHours)!.getTime();
}

/**
 * May the caller edit the records of this session right now (D-5)?
 * - `draft` → yes (any role with attendance.write);
 * - `finalized` → teachers only inside the school's edit window, the School
 *   Admin always (outside the window the API additionally requires a reason);
 * - `cancelled` → never.
 */
export function canEditSession(input: {
  status: SessionRow["status"];
  finalizedAt: Date | null;
  windowHours: number;
  role: Role | undefined;
  now: Date;
}): boolean {
  if (input.status === "cancelled") return false;
  if (input.status === "draft") return true;
  if (input.role === "school_admin") return true;
  return withinEditWindow(input.finalizedAt, input.windowHours, input.now);
}

function scopeMatches(
  scopes: readonly AssignmentScope[],
  target: {
    academicYearId: string;
    classId: string;
    sectionId: string;
    subjectId: string | null;
  },
): boolean {
  return scopes.some(
    (scope) =>
      scope.academicYearId === target.academicYearId &&
      scope.classId === target.classId &&
      (scope.sectionId === null || scope.sectionId === target.sectionId) &&
      (scope.subjectId === null ||
        target.subjectId === null ||
        scope.subjectId === target.subjectId),
  );
}

function emptyCounts(): AttendanceCounts {
  return { present: 0, absent: 0, late: 0, excused: 0, total: 0 };
}

function countsFromStatusMap(
  map: Record<string, number> | undefined,
): AttendanceCounts {
  if (map === undefined) return emptyCounts();
  const present = map.present ?? 0;
  const absent = map.absent ?? 0;
  const late = map.late ?? 0;
  const excused = map.excused ?? 0;
  return { present, absent, late, excused, total: present + absent + late + excused };
}

function toDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function toSession(
  row: SessionRow,
  counts: AttendanceCounts,
  options: {
    windowHours: number;
    role: Role | undefined;
    now: Date;
  },
): AttendanceSession {
  const endsAt = editWindowEndsAt(row.finalizedAt, options.windowHours);
  return {
    id: row.id,
    academicYearId: row.academicYearId,
    academicYearName: row.academicYear.name,
    classId: row.classId,
    className: row.class.name,
    sectionId: row.sectionId,
    sectionName: row.section.name,
    subjectId: row.subjectId,
    subjectName: row.subject?.name ?? null,
    periodNo: row.periodNo,
    sessionDate: dateOnly(row.sessionDate),
    status: row.status,
    takenById: row.takenById,
    takenByName: row.takenBy.name,
    finalizedAt: row.finalizedAt === null ? null : row.finalizedAt.toISOString(),
    finalizedByName: row.finalizedBy?.name ?? null,
    reopenedReason: row.reopenedReason,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    counts,
    canEdit: canEditSession({
      status: row.status,
      finalizedAt: row.finalizedAt,
      windowHours: options.windowHours,
      role: options.role,
      now: options.now,
    }),
    editWindowEndsAt: endsAt === null ? null : endsAt.toISOString(),
  };
}

function mergeRoster(
  roster: readonly RosterRow[],
  records: readonly RecordRow[],
): AttendanceRosterEntry[] {
  const byStudent = new Map(records.map((record) => [record.studentId, record]));
  return roster.map((entry) => {
    const record = byStudent.get(entry.studentId);
    return {
      studentId: entry.studentId,
      studentCode: entry.studentCode,
      fullName: entry.fullName,
      rollNo: entry.rollNo,
      enrollmentId: entry.enrollmentId,
      status: record?.status ?? null,
      note: record?.note ?? null,
    };
  });
}

/**
 * Attendance service (P9-02, US-030/US-031).
 *
 * - create/open: one session per slot (`NULLS NOT DISTINCT` unique index) —
 *   asking again opens the existing session instead of creating a second;
 * - bulk upsert: one record per student per session, student must have an
 *   active enrollment in the session's section;
 * - finalize: teacher or admin; reopen: School Admin only, with a reason;
 * - edits after finalize follow D-5 (edit window from `finalized_at`) and are
 *   audited; after the window a reason is mandatory and only the admin may;
 * - the teacher role is limited to their active assignment scopes.
 */
@Injectable()
export class AttendanceService {
  constructor(
    @Inject(AttendanceRepository) private readonly repo: AttendanceRepository,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private async settings(
    ctx: TenantCtx,
    schoolId: string,
  ): Promise<{
    attendanceEditWindowHours: number;
    cancelledSessionsCountInPercentage: boolean;
  }> {
    const settings = await this.repo.settings(ctx, schoolId);
    return (
      settings ?? {
        attendanceEditWindowHours: 24,
        cancelledSessionsCountInPercentage: false,
      }
    );
  }

  private async scopesFor(
    ctx: TenantCtx,
    caller: AttendanceCaller,
  ): Promise<readonly AssignmentScope[] | null> {
    if (caller.role !== "teacher") return null;
    return this.repo.listTeacherScopes(ctx, caller.userId);
  }

  private async detailFor(
    ctx: TenantCtx,
    row: SessionRow,
    options: { windowHours: number; role: Role | undefined; now: Date },
  ): Promise<AttendanceSessionDetail> {
    const [roster, records] = await Promise.all([
      this.repo.listRoster(ctx, {
        academicYearId: row.academicYearId,
        classId: row.classId,
        sectionId: row.sectionId,
      }),
      this.repo.listRecords(ctx, row.id),
    ]);
    const counts = emptyCounts();
    for (const record of records) {
      counts[record.status] += 1;
      counts.total += 1;
    }
    return {
      ...toSession(row, counts, options),
      roster: mergeRoster(roster, records),
    };
  }

  async openSession(
    ctx: TenantCtx,
    schoolId: string,
    caller: AttendanceCaller,
    input: OpenAttendanceSessionInput,
  ): Promise<AttendanceSessionDetail> {
    const settings = await this.settings(ctx, schoolId);
    const now = new Date();

    const year =
      input.academicYearId === undefined
        ? await this.repo.findCurrentAcademicYear(ctx)
        : await this.repo.findAcademicYear(ctx, input.academicYearId);
    const [klass, section, subject] = await Promise.all([
      this.repo.findClass(ctx, input.classId),
      this.repo.findSection(ctx, input.sectionId),
      input.subjectId === undefined
        ? Promise.resolve(null)
        : this.repo.findSubject(ctx, input.subjectId),
    ]);

    const fieldErrors: Record<string, string> = {};
    if (year === null) {
      fieldErrors.academicYearId =
        "Choose a valid academic year (no current year is set).";
    }
    if (klass === null) fieldErrors.classId = "Choose a valid class.";
    if (section === null) fieldErrors.sectionId = "Choose a valid section.";
    else if (section.classId !== input.classId) {
      fieldErrors.sectionId = "The section belongs to another class.";
    }
    if (input.subjectId !== undefined && subject === null) {
      fieldErrors.subjectId = "Choose a valid subject.";
    }
    if (Object.keys(fieldErrors).length > 0) throw validation(fieldErrors);

    const academicYearId = year!.id;
    const scopes = await this.scopesFor(ctx, caller);
    if (scopes !== null) {
      const allowed = scopeMatches(scopes, {
        academicYearId,
        classId: input.classId,
        sectionId: input.sectionId,
        subjectId: input.subjectId ?? null,
      });
      if (!allowed) {
        throw new AppError(
          "FORBIDDEN",
          "You are not assigned to this class or section.",
        );
      }
    }

    const slot = {
      schoolId,
      sectionId: input.sectionId,
      sessionDate: toDate(input.sessionDate),
      periodNo: input.periodNo ?? null,
      subjectId: input.subjectId ?? null,
    };
    const existing = await this.repo.findSessionBySlot(ctx, slot);
    if (existing !== null) {
      return this.detailFor(ctx, existing, {
        windowHours: settings.attendanceEditWindowHours,
        role: caller.role,
        now,
      });
    }

    try {
      const created = await this.repo.createSession(ctx, {
        schoolId,
        academicYearId,
        classId: input.classId,
        sectionId: input.sectionId,
        subjectId: slot.subjectId,
        periodNo: slot.periodNo,
        sessionDate: slot.sessionDate,
        takenById: caller.userId,
      });
      return this.detailFor(ctx, created, {
        windowHours: settings.attendanceEditWindowHours,
        role: caller.role,
        now,
      });
    } catch (error) {
      // Concurrent create for the same slot: the unique index wins, open it.
      if (uniqueIndex(error) !== null) {
        const raced = await this.repo.findSessionBySlot(ctx, slot);
        if (raced !== null) {
          return this.detailFor(ctx, raced, {
            windowHours: settings.attendanceEditWindowHours,
            role: caller.role,
            now,
          });
        }
        throw conflict("This attendance session already exists.");
      }
      if (isForeignKeyViolation(error)) {
        throw validation({
          classId: "The selected year, class or section is not valid.",
        });
      }
      throw error;
    }
  }

  async listSessions(
    ctx: TenantCtx,
    schoolId: string,
    caller: AttendanceCaller,
    query: AttendanceSessionListQuery,
  ): Promise<AttendanceSessionList> {
    const settings = await this.settings(ctx, schoolId);
    const scopes = await this.scopesFor(ctx, caller);
    const { rows, total } = await this.repo.listSessions(
      ctx,
      schoolId,
      query,
      scopes,
    );
    const counts = await this.repo.recordCounts(
      ctx,
      rows.map((row) => row.id),
    );
    const now = new Date();
    const items = rows.map((row) =>
      toSession(row, countsFromStatusMap(counts.get(row.id)), {
        windowHours: settings.attendanceEditWindowHours,
        role: caller.role,
        now,
      }),
    );
    return buildPageResult(items, total, query);
  }

  private async scopedSession(
    ctx: TenantCtx,
    id: string,
    caller: AttendanceCaller,
  ): Promise<SessionRow> {
    const row = await this.repo.findSession(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");
    const scopes = await this.scopesFor(ctx, caller);
    if (scopes !== null) {
      const allowed = scopeMatches(scopes, {
        academicYearId: row.academicYearId,
        classId: row.classId,
        sectionId: row.sectionId,
        subjectId: row.subjectId,
      });
      // Outside the teacher's scope the session does not exist for them.
      if (!allowed) throw new AppError("NOT_FOUND");
    }
    return row;
  }

  async getSession(
    ctx: TenantCtx,
    schoolId: string,
    caller: AttendanceCaller,
    id: string,
  ): Promise<AttendanceSessionDetail> {
    const settings = await this.settings(ctx, schoolId);
    const row = await this.scopedSession(ctx, id, caller);
    return this.detailFor(ctx, row, {
      windowHours: settings.attendanceEditWindowHours,
      role: caller.role,
      now: new Date(),
    });
  }

  async putRecords(
    ctx: TenantCtx,
    schoolId: string,
    caller: AttendanceCaller,
    id: string,
    input: BulkUpsertRecordsInput,
  ): Promise<AttendanceSessionDetail> {
    const settings = await this.settings(ctx, schoolId);
    const now = new Date();
    const row = await this.scopedSession(ctx, id, caller);
    if (row.status === "cancelled") {
      throw conflict("A cancelled session cannot be edited.");
    }

    const finalized = row.status === "finalized";
    const inWindow = withinEditWindow(
      row.finalizedAt,
      settings.attendanceEditWindowHours,
      now,
    );
    if (finalized) {
      if (caller.role === "teacher" && !inWindow) {
        throw new AppError(
          "FORBIDDEN",
          "The edit window has ended. Ask a school admin to reopen the session.",
        );
      }
      if (caller.role !== "teacher" && !inWindow && input.reason === undefined) {
        throw validation({
          reason: "Enter a reason to edit after the edit window.",
        });
      }
    }

    const roster = await this.repo.listRoster(ctx, {
      academicYearId: row.academicYearId,
      classId: row.classId,
      sectionId: row.sectionId,
    });
    const enrollmentByStudent = new Map(
      roster.map((entry) => [entry.studentId, entry.enrollmentId]),
    );
    const unknown = input.records.filter(
      (record) => !enrollmentByStudent.has(record.studentId),
    );
    if (unknown.length > 0) {
      throw validation({
        records:
          "Every student needs an active enrollment in this session's section.",
      });
    }
    const seen = new Set<string>();
    for (const record of input.records) {
      if (seen.has(record.studentId)) {
        throw validation({
          records: "Each student may appear only once per session.",
        });
      }
      seen.add(record.studentId);
    }

    await this.repo.upsertRecords(
      ctx,
      schoolId,
      id,
      caller.userId,
      input.records.map((record) => ({
        studentId: record.studentId,
        enrollmentId: enrollmentByStudent.get(record.studentId)!,
        status: record.status,
        note: record.note ?? null,
      })),
    );

    if (finalized) {
      await this.audit.record({
        action: "attendance.records_updated",
        targetType: "attendance_session",
        targetId: id,
        summary: {
          finalized: true,
          withinEditWindow: inWindow,
          reasonProvided: input.reason !== undefined,
          recordCount: input.records.length,
        },
      });
    }

    const refreshed = await this.repo.findSession(ctx, id);
    if (refreshed === null) throw new AppError("NOT_FOUND");
    return this.detailFor(ctx, refreshed, {
      windowHours: settings.attendanceEditWindowHours,
      role: caller.role,
      now,
    });
  }

  async finalizeSession(
    ctx: TenantCtx,
    schoolId: string,
    caller: AttendanceCaller,
    id: string,
  ): Promise<AttendanceSessionDetail> {
    const settings = await this.settings(ctx, schoolId);
    const row = await this.scopedSession(ctx, id, caller);
    if (row.status === "finalized") {
      throw conflict("This session is already finalized.");
    }
    if (row.status === "cancelled") {
      throw conflict("A cancelled session cannot be finalized.");
    }
    const records = await this.repo.listRecords(ctx, id);
    if (records.length === 0) {
      throw validation({
        records: "Save the attendance before finalizing the session.",
      });
    }
    const updated = await this.repo.finalizeSession(ctx, id, caller.userId);
    if (updated === null) throw new AppError("NOT_FOUND");
    return this.detailFor(ctx, updated, {
      windowHours: settings.attendanceEditWindowHours,
      role: caller.role,
      now: new Date(),
    });
  }

  async reopenSession(
    ctx: TenantCtx,
    schoolId: string,
    caller: AttendanceCaller,
    id: string,
    input: ReopenAttendanceSessionInput,
  ): Promise<AttendanceSessionDetail> {
    if (caller.role !== "school_admin") {
      throw new AppError(
        "FORBIDDEN",
        "Only a school admin can reopen a finalized session.",
      );
    }
    const settings = await this.settings(ctx, schoolId);
    const row = await this.repo.findSession(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");
    if (row.status !== "finalized") {
      throw conflict("Only a finalized session can be reopened.");
    }
    const updated = await this.repo.reopenSession(ctx, id, input.reason);
    if (updated === null) throw new AppError("NOT_FOUND");
    return this.detailFor(ctx, updated, {
      windowHours: settings.attendanceEditWindowHours,
      role: caller.role,
      now: new Date(),
    });
  }

  /**
   * Summary by class and student for a date range (US-031). The percentage is
   * always computed server-side from the pure summary module (P9-03); the
   * cancelled-session policy comes from the school settings.
   */
  async summary(
    ctx: TenantCtx,
    schoolId: string,
    caller: AttendanceCaller,
    query: AttendanceSummaryQuery,
  ): Promise<AttendanceSummary> {
    const settings = await this.settings(ctx, schoolId);
    const scopes = await this.scopesFor(ctx, caller);
    const options: SummaryOptions = {
      cancelledSessionsCounted: settings.cancelledSessionsCountInPercentage,
    };
    const dateFrom = toDate(query.dateFrom);
    const dateTo = toDate(query.dateTo);

    const emptyTotals: AttendanceSummaryCounts = {
      sessions: 0,
      present: 0,
      absent: 0,
      late: 0,
      excused: 0,
      percentage: 0,
    };
    if (scopes !== null && scopes.length === 0) {
      return {
        dateFrom: query.dateFrom,
        dateTo: query.dateTo,
        cancelledSessionsCounted: settings.cancelledSessionsCountInPercentage,
        totals: emptyTotals,
        byClass: [],
        byStudent: [],
      };
    }

    const sessions = await this.repo.summarySessions(ctx, schoolId, {
      dateFrom,
      dateTo,
      ...(query.academicYearId === undefined
        ? {}
        : { academicYearId: query.academicYearId }),
      ...(query.classId === undefined ? {} : { classId: query.classId }),
      ...(query.sectionId === undefined ? {} : { sectionId: query.sectionId }),
      scopes,
    });
    const records = await this.repo.summaryRecords(
      ctx,
      sessions.map((session) => session.id),
    );

    const totalsResult = summarizeRecords(
      records,
      options,
      sessions
        .filter(
          (session) =>
            options.cancelledSessionsCounted || session.status !== "cancelled",
        )
        .map((session) => session.id),
    );

    const classNames = new Map(
      sessions.map((session) => [session.classId, session.className]),
    );
    const sessionById = new Map(sessions.map((session) => [session.id, session]));
    const byClassGroups = summarizeGrouped(
      records,
      options,
      (record) => sessionById.get(record.sessionId)?.classId ?? "unknown",
    );
    const byClass = [...classNames.entries()].map(([classId, className]) => {
      const result = byClassGroups.get(classId) ?? {
        sessions: 0,
        present: 0,
        absent: 0,
        late: 0,
        excused: 0,
        total: 0,
        percentage: 0,
      };
      return {
        classId,
        className,
        sessions: result.sessions,
        present: result.present,
        absent: result.absent,
        late: result.late,
        excused: result.excused,
        percentage: result.percentage,
      };
    });

    const byStudentGroups = summarizeGrouped(
      records,
      options,
      (record) => record.studentId,
    );
    const studentMeta = new Map(
      records.map((record) => [
        record.studentId,
        {
          studentCode: record.studentCode,
          fullName: record.fullName,
          className: record.className,
          sectionName: record.sectionName,
        },
      ]),
    );
    const byStudent = [...byStudentGroups.entries()].map(([studentId, result]) => {
      const meta = studentMeta.get(studentId)!;
      return {
        studentId,
        studentCode: meta.studentCode,
        fullName: meta.fullName,
        className: meta.className,
        sectionName: meta.sectionName,
        sessions: result.sessions,
        present: result.present,
        absent: result.absent,
        late: result.late,
        excused: result.excused,
        percentage: result.percentage,
      };
    });

    return {
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
      cancelledSessionsCounted: settings.cancelledSessionsCountInPercentage,
      totals: {
        sessions: totalsResult.sessions,
        present: totalsResult.present,
        absent: totalsResult.absent,
        late: totalsResult.late,
        excused: totalsResult.excused,
        percentage: totalsResult.percentage,
      },
      byClass,
      byStudent,
    };
  }
}

/** Exported for the P9-03 deterministic unit tests. */
export { attendancePercentage };
