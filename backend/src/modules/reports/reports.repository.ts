import { Inject, Injectable } from "@nestjs/common";
import type {
  FeeReportRow,
  ResultSummaryRow,
  StudentReportRow,
} from "@sms/contracts";
import {
  escapeLike,
  paginationArgs,
} from "../../common/pagination/pagination.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import { feeCollectionReportRows } from "../../database/tenant-raw.js";
import type { Prisma } from "../../generated/prisma/client.js";

/** (academicYearId, classId) pairs a teacher is actively assigned to. */
export interface ReportScopePair {
  readonly academicYearId: string;
  readonly classId: string;
}

export interface StudentReportArgs {
  readonly page: number;
  readonly pageSize: number;
  readonly sortBy?: string | undefined;
  readonly sortOrder: "asc" | "desc";
  readonly search?: string | undefined;
  readonly academicYearId?: string | undefined;
  readonly classId?: string | undefined;
  readonly sectionId?: string | undefined;
  readonly status?: string | undefined;
  /** `null` = no scope restriction (admin/accountant). */
  readonly scope: readonly ReportScopePair[] | null;
}

export interface StudentReportResult {
  readonly rows: StudentReportRow[];
  readonly total: number;
  readonly statusCounts: Readonly<Record<string, number>>;
}

export interface AttendanceReportArgs {
  readonly academicYearId?: string | undefined;
  readonly classId?: string | undefined;
  readonly sectionId?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly scope: readonly ReportScopePair[] | null;
  readonly cancelledSessionsCounted: boolean;
}

export interface FeeReportArgs {
  readonly academicYearId?: string | undefined;
  readonly classId?: string | undefined;
  readonly sectionId?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly scope: readonly ReportScopePair[] | null;
}

export interface ResultReportArgs {
  readonly sortBy?: string | undefined;
  readonly sortOrder: "asc" | "desc";
  readonly search?: string | undefined;
  readonly academicYearId?: string | undefined;
  readonly classId?: string | undefined;
  readonly sectionId?: string | undefined;
  readonly examId?: string | undefined;
  readonly scope: readonly ReportScopePair[] | null;
}

export interface ReportExportRow {
  readonly id: string;
  readonly reportType: string;
  readonly status: string;
  readonly rowCount: number | null;
  readonly createdAt: Date;
  readonly completedAt: Date | null;
  readonly expiresAt: Date | null;
}

export interface ReportExportFile {
  readonly id: string;
  readonly storageKey: string;
  readonly originalName: string | null;
  readonly mimeType: string;
  readonly bytes: bigint;
}

export interface CreateExportFileInput {
  readonly storageKey: string;
  readonly originalName: string;
  readonly mimeType: string;
  readonly bytes: bigint;
  readonly checksumSha256: Uint8Array<ArrayBuffer>;
  readonly uploadedById: string;
}

const STUDENT_INCLUDE = {
  enrollments: {
    orderBy: { createdAt: "desc" as const },
    take: 1,
    include: {
      class: { select: { name: true } },
      section: { select: { name: true } },
    },
  },
  guardians: {
    where: { isPrimary: true },
    take: 1,
    include: { guardian: { select: { fullName: true, phone: true } } },
  },
} satisfies Prisma.StudentInclude;

type StudentWithRelations = Prisma.StudentGetPayload<{
  include: typeof STUDENT_INCLUDE;
}>;

const RESULT_INCLUDE = {
  exam: {
    select: {
      id: true,
      name: true,
      academicYearId: true,
      classId: true,
      class: { select: { name: true } },
    },
  },
  enrollment: { select: { section: { select: { name: true } } } },
  student: { select: { studentCode: true, fullName: true } },
} satisfies Prisma.ExamResultInclude;

type ResultWithRelations = Prisma.ExamResultGetPayload<{
  include: typeof RESULT_INCLUDE;
}>;

function isoDate(value: Date | null): string | null {
  return value === null ? null : value.toISOString().slice(0, 10);
}

function toStudentRow(row: StudentWithRelations): StudentReportRow {
  const enrollment = row.enrollments[0];
  const guardian = row.guardians[0];
  return {
    studentId: row.id,
    studentCode: row.studentCode,
    fullName: row.fullName,
    gender: row.gender,
    dateOfBirth: isoDate(row.dateOfBirth),
    status: row.status,
    admittedOn: isoDate(row.admittedOn),
    className: enrollment?.class.name ?? null,
    sectionName: enrollment?.section?.name ?? null,
    rollNo: enrollment?.rollNo ?? null,
    guardianName: guardian?.guardian.fullName ?? null,
    guardianPhone: guardian?.guardian.phone ?? null,
  };
}

function toResultRow(row: ResultWithRelations): ResultSummaryRow {
  return {
    resultId: row.id,
    examId: row.examId,
    examName: row.exam.name,
    className: row.exam.class.name,
    sectionName: row.enrollment.section?.name ?? null,
    studentId: row.studentId,
    studentCode: row.student.studentCode,
    fullName: row.student.fullName,
    totalMarks: row.totalMarks.toFixed(2),
    percentage: row.percentage.toFixed(2),
    gradeLabel: row.gradeLabel,
    gradePoint: row.gradePoint.toFixed(2),
    isPass: row.isPass,
    rank: row.rank,
  };
}

/**
 * Reports repository (P13-01/P13-02). Every statement runs through the
 * tenant-scoped Prisma client (RLS filters rows by the session's school);
 * the fee report reads the security_invoker `invoice_balances` view through
 * the raw-SQL boundary in `tenant-raw.ts` inside the same tenant context.
 */
@Injectable()
export class ReportsRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  async cancelledSessionsCounted(
    ctx: TenantCtx,
    schoolId: string,
  ): Promise<boolean> {
    const row = await this.db.forTenant(ctx).schoolSetting.findUnique({
      where: { schoolId },
      select: { cancelledSessionsCountInPercentage: true },
    });
    return row?.cancelledSessionsCountInPercentage ?? false;
  }

  async teacherScopes(
    ctx: TenantCtx,
    userId: string,
  ): Promise<ReportScopePair[]> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const teacher = await tx.teacher.findFirst({
        where: { userId, deletedAt: null },
        select: { id: true },
      });
      if (teacher === null) return [];
      const assignments = await tx.teacherAssignment.findMany({
        where: { teacherId: teacher.id, isActive: true },
        select: { academicYearId: true, classId: true },
      });
      const seen = new Map<string, ReportScopePair>();
      for (const row of assignments) {
        seen.set(`${row.academicYearId}:${row.classId}`, {
          academicYearId: row.academicYearId,
          classId: row.classId,
        });
      }
      return [...seen.values()];
    });
  }

  // -------------------------------------------------------------------------
  // Students report
  // -------------------------------------------------------------------------

  private enrollmentWhere(
    args: Pick<
      StudentReportArgs,
      "academicYearId" | "classId" | "sectionId" | "scope"
    >,
  ): Prisma.StudentEnrollmentWhereInput | undefined {
    const where: Prisma.StudentEnrollmentWhereInput = {};
    if (args.academicYearId !== undefined) {
      where.academicYearId = args.academicYearId;
    }
    if (args.classId !== undefined) where.classId = args.classId;
    if (args.sectionId !== undefined) where.sectionId = args.sectionId;
    if (args.scope !== null) {
      where.OR = args.scope.map((pair) => ({
        academicYearId: pair.academicYearId,
        classId: pair.classId,
      }));
    }
    return Object.keys(where).length === 0 ? undefined : where;
  }

  private studentWhere(
    schoolId: string,
    args: Pick<
      StudentReportArgs,
      "search" | "academicYearId" | "classId" | "sectionId" | "status" | "scope"
    >,
  ): Prisma.StudentWhereInput {
    const and: Prisma.StudentWhereInput[] = [{ schoolId, deletedAt: null }];
    if (args.status !== undefined) {
      and.push({ status: args.status as Prisma.StudentWhereInput["status"] });
    }
    if (args.search !== undefined) {
      const pattern = escapeLike(args.search);
      and.push({
        OR: [
          { fullName: { contains: pattern, mode: "insensitive" } },
          { studentCode: { contains: pattern, mode: "insensitive" } },
        ],
      });
    }
    const enrollment = this.enrollmentWhere(args);
    if (enrollment !== undefined) {
      and.push({ enrollments: { some: enrollment } });
    }
    return { AND: and };
  }

  async studentsPage(
    ctx: TenantCtx,
    schoolId: string,
    args: StudentReportArgs,
  ): Promise<StudentReportResult> {
    if (args.scope !== null && args.scope.length === 0) {
      return { rows: [], total: 0, statusCounts: {} };
    }
    const where = this.studentWhere(schoolId, args);
    const enrollment = this.enrollmentWhere(args);
    const orderBy: Prisma.StudentOrderByWithRelationInput[] =
      args.sortBy === "studentCode"
        ? [{ studentCode: args.sortOrder }, { id: args.sortOrder }]
        : args.sortBy === "admittedOn"
          ? [{ admittedOn: args.sortOrder }, { id: args.sortOrder }]
          : [{ fullName: args.sortOrder }, { id: args.sortOrder }];
    const page = paginationArgs({ page: args.page, pageSize: args.pageSize });
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows, groups] = await Promise.all([
        tx.student.count({ where }),
        tx.student.findMany({
          where,
          include: {
            ...STUDENT_INCLUDE,
            enrollments: {
              ...STUDENT_INCLUDE.enrollments,
              ...(enrollment === undefined
                ? {}
                : { where: enrollment as Prisma.StudentEnrollmentWhereInput }),
            },
          },
          orderBy,
          skip: page.skip,
          take: page.take,
        }),
        tx.student.groupBy({
          by: ["status"],
          where,
          _count: { _all: true },
        }),
      ]);
      const statusCounts: Record<string, number> = {};
      for (const group of groups) {
        statusCounts[group.status] = group._count._all;
      }
      return { rows: rows.map(toStudentRow), total, statusCounts };
    });
  }

  /** All filtered students for an export (reads at most `take` rows). */
  async studentsAll(
    ctx: TenantCtx,
    schoolId: string,
    args: Omit<StudentReportArgs, "page" | "pageSize">,
    take: number,
  ): Promise<StudentReportRow[]> {
    if (args.scope !== null && args.scope.length === 0) return [];
    const where = this.studentWhere(schoolId, args);
    const enrollment = this.enrollmentWhere(args);
    const orderBy: Prisma.StudentOrderByWithRelationInput[] =
      args.sortBy === "studentCode"
        ? [{ studentCode: "asc" }, { id: "asc" }]
        : args.sortBy === "admittedOn"
          ? [{ admittedOn: "asc" }, { id: "asc" }]
          : [{ fullName: "asc" }, { id: "asc" }];
    const rows = await this.db.forTenant(ctx).student.findMany({
      where,
      include: {
        ...STUDENT_INCLUDE,
        enrollments: {
          ...STUDENT_INCLUDE.enrollments,
          ...(enrollment === undefined
            ? {}
            : { where: enrollment as Prisma.StudentEnrollmentWhereInput }),
        },
      },
      orderBy,
      take,
    });
    return rows.map(toStudentRow);
  }

  // -------------------------------------------------------------------------
  // Attendance summary report
  // -------------------------------------------------------------------------

  async attendanceSessions(
    ctx: TenantCtx,
    schoolId: string,
    args: Pick<
      AttendanceReportArgs,
      "academicYearId" | "classId" | "sectionId" | "from" | "to" | "scope"
    >,
  ): Promise<
    Array<{
      id: string;
      status: "draft" | "finalized" | "cancelled";
      className: string;
      sectionName: string;
    }>
  > {
    const and: Prisma.AttendanceSessionWhereInput[] = [{ schoolId }];
    if (args.academicYearId !== undefined) {
      and.push({ academicYearId: args.academicYearId });
    }
    if (args.classId !== undefined) and.push({ classId: args.classId });
    if (args.sectionId !== undefined) and.push({ sectionId: args.sectionId });
    if (args.from !== undefined) {
      and.push({ sessionDate: { gte: new Date(`${args.from}T00:00:00Z`) } });
    }
    if (args.to !== undefined) {
      and.push({ sessionDate: { lte: new Date(`${args.to}T00:00:00Z`) } });
    }
    if (args.scope !== null) {
      and.push({
        OR: args.scope.map((pair) => ({
          academicYearId: pair.academicYearId,
          classId: pair.classId,
        })),
      });
    }
    const rows = await this.db.forTenant(ctx).attendanceSession.findMany({
      where: { AND: and },
      select: {
        id: true,
        status: true,
        class: { select: { name: true } },
        section: { select: { name: true } },
      },
      orderBy: { id: "asc" },
    });
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      className: row.class.name,
      sectionName: row.section.name,
    }));
  }

  async attendanceRecords(
    ctx: TenantCtx,
    sessionIds: readonly string[],
  ): Promise<
    Array<{
      sessionId: string;
      studentId: string;
      status: "present" | "absent" | "late" | "excused";
      studentCode: string;
      fullName: string;
    }>
  > {
    if (sessionIds.length === 0) return [];
    const rows = await this.db.forTenant(ctx).attendanceRecord.findMany({
      where: { sessionId: { in: [...sessionIds] } },
      select: {
        sessionId: true,
        studentId: true,
        status: true,
        student: { select: { studentCode: true, fullName: true } },
      },
      orderBy: { id: "asc" },
    });
    return rows.map((row) => ({
      sessionId: row.sessionId,
      studentId: row.studentId,
      status: row.status,
      studentCode: row.student.studentCode,
      fullName: row.student.fullName,
    }));
  }

  // -------------------------------------------------------------------------
  // Fee collection report
  // -------------------------------------------------------------------------

  async feeRows(ctx: TenantCtx, args: FeeReportArgs): Promise<FeeReportRow[]> {
    if (args.scope !== null && args.scope.length === 0) return [];
    const years =
      args.scope === null
        ? null
        : [...new Set(args.scope.map((pair) => pair.academicYearId))];
    const classes =
      args.scope === null
        ? null
        : [...new Set(args.scope.map((pair) => pair.classId))];
    const rows = await this.db.tenantTransaction(ctx, (tx) =>
      feeCollectionReportRows(tx, {
        academicYearId: args.academicYearId ?? null,
        classId: args.classId ?? null,
        sectionId: args.sectionId ?? null,
        fromDate: args.from ?? null,
        toDate: args.to ?? null,
        scopeYears: years,
        scopeClasses: classes,
      }),
    );
    return rows.map((row) => ({
      studentId: row.student_id,
      studentCode: row.student_code,
      fullName: row.full_name,
      className: row.class_name,
      sectionName: row.section_name,
      invoiced: row.invoiced,
      paid: row.paid,
      outstanding: row.outstanding,
    }));
  }

  // -------------------------------------------------------------------------
  // Result summary report
  // -------------------------------------------------------------------------

  async resultRows(
    ctx: TenantCtx,
    schoolId: string,
    args: ResultReportArgs,
  ): Promise<ResultSummaryRow[]> {
    if (args.scope !== null && args.scope.length === 0) return [];
    const and: Prisma.ExamResultWhereInput[] = [{ schoolId }];
    if (args.examId !== undefined) and.push({ examId: args.examId });
    if (args.academicYearId !== undefined) {
      and.push({ exam: { academicYearId: args.academicYearId } });
    }
    if (args.classId !== undefined) {
      and.push({ exam: { classId: args.classId } });
    }
    if (args.sectionId !== undefined) {
      and.push({ enrollment: { sectionId: args.sectionId } });
    }
    if (args.scope !== null) {
      and.push({
        OR: args.scope.map((pair) => ({
          exam: {
            academicYearId: pair.academicYearId,
            classId: pair.classId,
          },
        })),
      });
    }
    if (args.search !== undefined) {
      const pattern = escapeLike(args.search);
      and.push({
        OR: [
          {
            student: {
              fullName: { contains: pattern, mode: "insensitive" },
            },
          },
          {
            student: {
              studentCode: { contains: pattern, mode: "insensitive" },
            },
          },
        ],
      });
    }
    const orderBy: Prisma.ExamResultOrderByWithRelationInput[] =
      args.sortBy === "fullName"
        ? [{ student: { fullName: args.sortOrder } }, { id: args.sortOrder }]
        : args.sortBy === "studentCode"
          ? [
              { student: { studentCode: args.sortOrder } },
              { id: args.sortOrder },
            ]
          : args.sortBy === "totalMarks"
            ? [{ totalMarks: args.sortOrder }, { id: args.sortOrder }]
            : args.sortBy === "rank"
              ? [{ rank: args.sortOrder }, { id: args.sortOrder }]
              : [{ percentage: args.sortOrder }, { id: args.sortOrder }];
    const rows = await this.db.forTenant(ctx).examResult.findMany({
      where: { AND: and },
      include: RESULT_INCLUDE,
      orderBy,
    });
    return rows.map(toResultRow);
  }

  // -------------------------------------------------------------------------
  // Exports (P13-02)
  // -------------------------------------------------------------------------

  async createExportWithFile(
    ctx: TenantCtx,
    schoolId: string,
    userId: string,
    input: {
      readonly reportType: string;
      readonly filters: Record<string, unknown>;
      readonly rowCount: number;
      readonly expiresAt: Date;
      readonly file: CreateExportFileInput;
    },
  ): Promise<ReportExportRow> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const created = await tx.reportExport.create({
        data: {
          schoolId,
          requestedBy: userId,
          reportType: input.reportType,
          filters: JSON.parse(
            JSON.stringify(input.filters),
          ) as Prisma.InputJsonObject,
          format: "csv",
          status: "processing",
        },
      });
      const file = await tx.fileAsset.create({
        data: {
          schoolId,
          storageKey: input.file.storageKey,
          originalName: input.file.originalName,
          mimeType: input.file.mimeType,
          bytes: input.file.bytes,
          checksumSha256: input.file.checksumSha256,
          kind: "other",
          linkedEntityType: "report_export",
          linkedEntityId: created.id,
          status: "ready",
          uploadedById: input.file.uploadedById,
        },
      });
      const updated = await tx.reportExport.update({
        where: { id: created.id },
        data: {
          status: "ready",
          rowCount: input.rowCount,
          fileId: file.id,
          completedAt: new Date(),
          expiresAt: input.expiresAt,
        },
      });
      return {
        id: updated.id,
        reportType: updated.reportType,
        status: updated.status,
        rowCount: updated.rowCount,
        createdAt: updated.createdAt,
        completedAt: updated.completedAt,
        expiresAt: updated.expiresAt,
      };
    });
  }

  async listExports(
    ctx: TenantCtx,
    schoolId: string,
    args: {
      readonly page: number;
      readonly pageSize: number;
      readonly sortBy?: string | undefined;
      readonly sortOrder: "asc" | "desc";
      readonly reportType?: string | undefined;
    },
  ): Promise<{ rows: ReportExportRow[]; total: number }> {
    const where: Prisma.ReportExportWhereInput = { schoolId };
    if (args.reportType !== undefined) where.reportType = args.reportType;
    const orderBy: Prisma.ReportExportOrderByWithRelationInput[] =
      args.sortBy === "reportType"
        ? [{ reportType: args.sortOrder }, { id: args.sortOrder }]
        : [{ createdAt: args.sortOrder }, { id: args.sortOrder }];
    const page = paginationArgs({ page: args.page, pageSize: args.pageSize });
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.reportExport.count({ where }),
        tx.reportExport.findMany({
          where,
          orderBy,
          skip: page.skip,
          take: page.take,
          select: {
            id: true,
            reportType: true,
            status: true,
            rowCount: true,
            createdAt: true,
            completedAt: true,
            expiresAt: true,
          },
        }),
      ]);
      return { rows, total };
    });
  }

  async findExportFile(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
  ): Promise<{
    export: ReportExportRow;
    file: ReportExportFile | null;
  } | null> {
    const row = await this.db.forTenant(ctx).reportExport.findFirst({
      where: { id, schoolId },
      include: { file: true },
    });
    if (row === null) return null;
    return {
      export: {
        id: row.id,
        reportType: row.reportType,
        status: row.status,
        rowCount: row.rowCount,
        createdAt: row.createdAt,
        completedAt: row.completedAt,
        expiresAt: row.expiresAt,
      },
      file:
        row.file === null
          ? null
          : {
              id: row.file.id,
              storageKey: row.file.storageKey,
              originalName: row.file.originalName,
              mimeType: row.file.mimeType,
              bytes: row.file.bytes,
            },
    };
  }

  async markExportExpired(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
  ): Promise<void> {
    await this.db.forTenant(ctx).reportExport.updateMany({
      where: { id, schoolId, status: "ready" },
      data: { status: "expired" },
    });
  }
}
