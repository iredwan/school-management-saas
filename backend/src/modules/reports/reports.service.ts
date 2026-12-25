import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { Inject, Injectable } from "@nestjs/common";
import {
  REPORT_EXPORT_RETENTION_DAYS,
  REPORT_EXPORT_ROW_LIMIT,
  type AttendanceReport,
  type AttendanceReportQuery,
  type AttendanceReportRow,
  type AttendanceReportTotals,
  type CreateReportExportInput,
  type FeeReport,
  type FeeReportQuery,
  type FeeReportRow,
  type FeeReportTotals,
  type ReportExport,
  type ReportExportList,
  type ReportExportListQuery,
  type ResultReport,
  type ResultReportQuery,
  type ResultSummaryRow,
  type StudentReport,
  type StudentReportQuery,
  type StudentReportTotals,
} from "@sms/contracts";
import type { Role } from "@sms/contracts/permissions";
import { AuditService } from "../../common/audit/audit.service.js";
import { AppError } from "../../common/errors/app-error.js";
import { buildPageMeta } from "../../common/pagination/pagination.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import {
  STORAGE_DRIVER,
  type StorageDriver,
} from "../../storage/storage.types.js";
import {
  attendancePercentage,
  countedRecords,
  summarizeGrouped,
} from "../attendance/attendance-summary.js";
import { csvChunks } from "./csv.js";
import {
  averageDecimalStrings,
  formatHundredths,
  parseHundredths,
  sumDecimalStrings,
} from "./decimal.js";
import {
  ReportsRepository,
  type ReportExportRow,
  type ReportScopePair,
} from "./reports.repository.js";

export interface ReportsCaller {
  readonly userId: string;
  readonly role: Role | undefined;
}

interface PageSlice<T> {
  readonly items: T[];
  readonly total: number;
}

interface CsvTable {
  readonly header: readonly string[];
  readonly rows: ReadonlyArray<readonly string[]>;
}

function slicePage<T>(
  rows: readonly T[],
  page: number,
  pageSize: number,
): PageSlice<T> {
  const skip = (page - 1) * pageSize;
  return { items: rows.slice(skip, skip + pageSize), total: rows.length };
}

function compareStrings(a: string | null, b: string | null): number {
  return (a ?? "").localeCompare(b ?? "", undefined, {
    sensitivity: "base",
    numeric: true,
  });
}

function compareDecimals(a: string, b: string): number {
  const left = parseHundredths(a);
  const right = parseHundredths(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

function matchesSearch(
  search: string | undefined,
  ...fields: ReadonlyArray<string | null>
): boolean {
  if (search === undefined) return true;
  const needle = search.toLocaleLowerCase();
  return fields.some((field) =>
    (field ?? "").toLocaleLowerCase().includes(needle),
  );
}

function newExportStorageKey(): string {
  return `r-${randomUUID()}`;
}

/** Drops undefined-valued keys so a stored filter object stays clean. */
function compactFilters(
  filters: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function toReportExport(row: ReportExportRow): ReportExport {
  const expired =
    row.expiresAt !== null && row.expiresAt.getTime() <= Date.now();
  return {
    id: row.id,
    reportType: row.reportType as ReportExport["reportType"],
    status: row.status as ReportExport["status"],
    rowCount: row.rowCount,
    createdAt: row.createdAt.toISOString(),
    completedAt:
      row.completedAt === null ? null : row.completedAt.toISOString(),
    expiresAt: row.expiresAt === null ? null : row.expiresAt.toISOString(),
    downloadAvailable: row.status === "ready" && !expired,
  };
}

/**
 * Reports & CSV exports service (P13-01/P13-02, US-063, AppFlow §5.10).
 *
 * Previews and export rows are produced by the same repository queries, so
 * the `totals` object is always computed from the same filtered dataset the
 * detail rows come from (Business Spec §7.3 "Reports"). Teacher callers are
 * scoped to their active `teacher_assignments`; exports require the
 * `reports.export` permission (enforced by the controller), are limited to
 * `REPORT_EXPORT_ROW_LIMIT` rows and are audited.
 */
@Injectable()
export class ReportsService {
  constructor(
    @Inject(ReportsRepository) private readonly repo: ReportsRepository,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private async resolveScope(
    ctx: TenantCtx,
    caller: ReportsCaller,
  ): Promise<readonly ReportScopePair[] | null> {
    if (caller.role !== "teacher") return null;
    return this.repo.teacherScopes(ctx, caller.userId);
  }

  // -------------------------------------------------------------------------
  // Students report (P13-01)
  // -------------------------------------------------------------------------

  async students(
    ctx: TenantCtx,
    schoolId: string,
    caller: ReportsCaller,
    query: StudentReportQuery,
  ): Promise<StudentReport> {
    const scope = await this.resolveScope(ctx, caller);
    const args = {
      page: query.page,
      pageSize: query.pageSize,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      search: query.search,
      academicYearId: query.academicYearId,
      classId: query.classId,
      sectionId: query.sectionId,
      status: query.status,
      scope,
    };
    const { rows, total, statusCounts } = await this.repo.studentsPage(
      ctx,
      schoolId,
      args,
    );
    const totals: StudentReportTotals = {
      students: total,
      active: statusCounts.active ?? 0,
      inactive: statusCounts.inactive ?? 0,
      graduated: statusCounts.graduated ?? 0,
      transferred: statusCounts.transferred ?? 0,
    };
    return {
      items: rows,
      ...buildPageMeta(total, query.page, query.pageSize),
      totals,
    };
  }

  // -------------------------------------------------------------------------
  // Attendance summary report (P13-01)
  // -------------------------------------------------------------------------

  private async attendanceRows(
    ctx: TenantCtx,
    schoolId: string,
    caller: ReportsCaller,
    filters: {
      readonly academicYearId?: string | undefined;
      readonly classId?: string | undefined;
      readonly sectionId?: string | undefined;
      readonly from?: string | undefined;
      readonly to?: string | undefined;
      readonly search?: string | undefined;
    },
  ): Promise<{
    rows: AttendanceReportRow[];
    totals: AttendanceReportTotals;
  }> {
    const scope = await this.resolveScope(ctx, caller);
    if (scope !== null && scope.length === 0) {
      return {
        rows: [],
        totals: {
          students: 0,
          sessions: 0,
          present: 0,
          absent: 0,
          late: 0,
          excused: 0,
          total: 0,
          percentage: "0.00",
        },
      };
    }
    const [cancelledSessionsCounted, sessions] = await Promise.all([
      this.repo.cancelledSessionsCounted(ctx, schoolId),
      this.repo.attendanceSessions(ctx, schoolId, {
        academicYearId: filters.academicYearId,
        classId: filters.classId,
        sectionId: filters.sectionId,
        from: filters.from,
        to: filters.to,
        scope,
      }),
    ]);
    if (sessions.length === 0) {
      return {
        rows: [],
        totals: {
          students: 0,
          sessions: 0,
          present: 0,
          absent: 0,
          late: 0,
          excused: 0,
          total: 0,
          percentage: "0.00",
        },
      };
    }
    const sessionMeta = new Map(
      sessions.map((session) => [session.id, session]),
    );
    const records = await this.repo.attendanceRecords(
      ctx,
      sessions.map((session) => session.id),
    );
    const mapped = records.map((record) => ({
      ...record,
      sessionStatus: sessionMeta.get(record.sessionId)?.status ?? "draft",
    }));
    const options = { cancelledSessionsCounted };
    const groups = summarizeGrouped(
      mapped,
      options,
      (record) => record.studentId,
    );
    const studentMeta = new Map<
      string,
      {
        studentCode: string;
        fullName: string;
        className: string | null;
        sectionName: string | null;
      }
    >();
    for (const record of mapped) {
      if (studentMeta.has(record.studentId)) continue;
      const session = sessionMeta.get(record.sessionId);
      studentMeta.set(record.studentId, {
        studentCode: record.studentCode,
        fullName: record.fullName,
        className: session?.className ?? null,
        sectionName: session?.sectionName ?? null,
      });
    }
    let rows: AttendanceReportRow[] = [];
    for (const [studentId, summary] of groups) {
      const meta = studentMeta.get(studentId);
      if (meta === undefined) continue;
      rows.push({
        studentId,
        ...meta,
        sessions: summary.sessions,
        present: summary.present,
        absent: summary.absent,
        late: summary.late,
        excused: summary.excused,
        total: summary.total,
        percentage: summary.percentage.toFixed(2),
      });
    }
    if (filters.search !== undefined) {
      rows = rows.filter((row) =>
        matchesSearch(filters.search, row.fullName, row.studentCode),
      );
    }
    const counts = { present: 0, absent: 0, late: 0, excused: 0 };
    for (const row of rows) {
      counts.present += row.present;
      counts.absent += row.absent;
      counts.late += row.late;
      counts.excused += row.excused;
    }
    const counted = countedRecords(mapped, options);
    const distinctSessions = new Set(counted.map((record) => record.sessionId));
    const totals: AttendanceReportTotals = {
      students: rows.length,
      sessions: distinctSessions.size,
      ...counts,
      total: counts.present + counts.absent + counts.late + counts.excused,
      percentage: attendancePercentage(counts).toFixed(2),
    };
    return { rows, totals };
  }

  async attendance(
    ctx: TenantCtx,
    schoolId: string,
    caller: ReportsCaller,
    query: AttendanceReportQuery,
  ): Promise<AttendanceReport> {
    const { rows, totals } = await this.attendanceRows(ctx, schoolId, caller, {
      academicYearId: query.academicYearId,
      classId: query.classId,
      sectionId: query.sectionId,
      from: query.from,
      to: query.to,
      search: query.search,
    });
    const sortBy = query.sortBy ?? "fullName";
    const order = query.sortOrder === "desc" ? -1 : 1;
    const sorted = [...rows].sort((a, b) => {
      if (sortBy === "studentCode") {
        return order * compareStrings(a.studentCode, b.studentCode);
      }
      if (sortBy === "percentage") {
        return order * compareDecimals(a.percentage, b.percentage);
      }
      return order * compareStrings(a.fullName, b.fullName);
    });
    const page = slicePage(sorted, query.page, query.pageSize);
    return {
      items: page.items,
      ...buildPageMeta(page.total, query.page, query.pageSize),
      totals,
    };
  }

  // -------------------------------------------------------------------------
  // Fee collection & outstanding report (P13-01)
  // -------------------------------------------------------------------------

  private async feeRows(
    ctx: TenantCtx,
    caller: ReportsCaller,
    filters: {
      readonly academicYearId?: string | undefined;
      readonly classId?: string | undefined;
      readonly sectionId?: string | undefined;
      readonly from?: string | undefined;
      readonly to?: string | undefined;
      readonly search?: string | undefined;
    },
  ): Promise<{ rows: FeeReportRow[]; totals: FeeReportTotals }> {
    // Finance reports are restricted to school admins and accountants; the
    // `reports.view` permission is also granted to teachers for other reports.
    if (caller.role !== "school_admin" && caller.role !== "accountant") {
      throw new AppError("FORBIDDEN");
    }
    const scope = await this.resolveScope(ctx, caller);
    let rows = await this.repo.feeRows(ctx, {
      academicYearId: filters.academicYearId,
      classId: filters.classId,
      sectionId: filters.sectionId,
      from: filters.from,
      to: filters.to,
      scope,
    });
    if (filters.search !== undefined) {
      rows = rows.filter((row) =>
        matchesSearch(filters.search, row.fullName, row.studentCode),
      );
    }
    rows = rows.map((row) => ({
      ...row,
      invoiced: formatHundredths(parseHundredths(row.invoiced)),
      paid: formatHundredths(parseHundredths(row.paid)),
      outstanding: formatHundredths(parseHundredths(row.outstanding)),
    }));
    const totals: FeeReportTotals = {
      students: rows.length,
      invoiced: sumDecimalStrings(rows.map((row) => row.invoiced)),
      paid: sumDecimalStrings(rows.map((row) => row.paid)),
      outstanding: sumDecimalStrings(rows.map((row) => row.outstanding)),
    };
    return { rows, totals };
  }

  async fees(
    ctx: TenantCtx,
    caller: ReportsCaller,
    query: FeeReportQuery,
  ): Promise<FeeReport> {
    const { rows, totals } = await this.feeRows(ctx, caller, {
      academicYearId: query.academicYearId,
      classId: query.classId,
      sectionId: query.sectionId,
      from: query.from,
      to: query.to,
      search: query.search,
    });
    const sortBy = query.sortBy ?? "fullName";
    const order = query.sortOrder === "desc" ? -1 : 1;
    const sorted = [...rows].sort((a, b) => {
      if (sortBy === "studentCode") {
        return order * compareStrings(a.studentCode, b.studentCode);
      }
      if (sortBy === "invoiced") {
        return order * compareDecimals(a.invoiced, b.invoiced);
      }
      if (sortBy === "paid") {
        return order * compareDecimals(a.paid, b.paid);
      }
      if (sortBy === "outstanding") {
        return order * compareDecimals(a.outstanding, b.outstanding);
      }
      return order * compareStrings(a.fullName, b.fullName);
    });
    const page = slicePage(sorted, query.page, query.pageSize);
    return {
      items: page.items,
      ...buildPageMeta(page.total, query.page, query.pageSize),
      totals,
    };
  }

  // -------------------------------------------------------------------------
  // Result summary report (P13-01)
  // -------------------------------------------------------------------------

  private async resultRows(
    ctx: TenantCtx,
    schoolId: string,
    caller: ReportsCaller,
    filters: {
      readonly academicYearId?: string | undefined;
      readonly classId?: string | undefined;
      readonly sectionId?: string | undefined;
      readonly examId?: string | undefined;
      readonly search?: string | undefined;
      readonly sortBy?: string | undefined;
      readonly sortOrder?: "asc" | "desc" | undefined;
    },
  ): Promise<ResultSummaryRow[]> {
    const scope = await this.resolveScope(ctx, caller);
    return this.repo.resultRows(ctx, schoolId, {
      sortBy: filters.sortBy,
      sortOrder: filters.sortOrder ?? "asc",
      search: filters.search,
      academicYearId: filters.academicYearId,
      classId: filters.classId,
      sectionId: filters.sectionId,
      examId: filters.examId,
      scope,
    });
  }

  async results(
    ctx: TenantCtx,
    schoolId: string,
    caller: ReportsCaller,
    query: ResultReportQuery,
  ): Promise<ResultReport> {
    const rows = await this.resultRows(ctx, schoolId, caller, {
      academicYearId: query.academicYearId,
      classId: query.classId,
      sectionId: query.sectionId,
      examId: query.examId,
      search: query.search,
      sortBy: query.sortBy ?? "percentage",
      sortOrder: query.sortBy === undefined ? "desc" : query.sortOrder,
    });
    const passed = rows.filter((row) => row.isPass).length;
    const totals = {
      results: rows.length,
      passed,
      failed: rows.length - passed,
      averagePercentage: averageDecimalStrings(
        rows.map((row) => row.percentage),
      ),
    };
    const page = slicePage(rows, query.page, query.pageSize);
    return {
      items: page.items,
      ...buildPageMeta(page.total, query.page, query.pageSize),
      totals,
    };
  }

  // -------------------------------------------------------------------------
  // CSV exports (P13-02)
  // -------------------------------------------------------------------------

  private async buildCsvTable(
    ctx: TenantCtx,
    schoolId: string,
    caller: ReportsCaller,
    input: CreateReportExportInput,
  ): Promise<CsvTable> {
    if (input.reportType === "students") {
      const scope = await this.resolveScope(ctx, caller);
      const rows = await this.repo.studentsAll(
        ctx,
        schoolId,
        {
          sortBy: undefined,
          sortOrder: "asc",
          search: input.filters.search,
          academicYearId: input.filters.academicYearId,
          classId: input.filters.classId,
          sectionId: input.filters.sectionId,
          status: input.filters.status,
          scope,
        },
        REPORT_EXPORT_ROW_LIMIT + 1,
      );
      return {
        header: [
          "Student code",
          "Full name",
          "Gender",
          "Date of birth",
          "Status",
          "Admitted on",
          "Class",
          "Section",
          "Roll no",
          "Guardian name",
          "Guardian phone",
        ],
        rows: rows.map((row) => [
          row.studentCode,
          row.fullName,
          row.gender,
          row.dateOfBirth ?? "",
          row.status,
          row.admittedOn ?? "",
          row.className ?? "",
          row.sectionName ?? "",
          row.rollNo === null ? "" : String(row.rollNo),
          row.guardianName ?? "",
          row.guardianPhone ?? "",
        ]),
      };
    }
    if (input.reportType === "attendance") {
      const { rows } = await this.attendanceRows(ctx, schoolId, caller, {
        academicYearId: input.filters.academicYearId,
        classId: input.filters.classId,
        sectionId: input.filters.sectionId,
        from: input.filters.from,
        to: input.filters.to,
      });
      const sorted = [...rows].sort(
        (a, b) =>
          compareStrings(a.fullName, b.fullName) ||
          compareStrings(a.studentCode, b.studentCode),
      );
      return {
        header: [
          "Student code",
          "Full name",
          "Class",
          "Section",
          "Sessions",
          "Present",
          "Absent",
          "Late",
          "Excused",
          "Total",
          "Percentage",
        ],
        rows: sorted.map((row) => [
          row.studentCode,
          row.fullName,
          row.className ?? "",
          row.sectionName ?? "",
          String(row.sessions),
          String(row.present),
          String(row.absent),
          String(row.late),
          String(row.excused),
          String(row.total),
          row.percentage,
        ]),
      };
    }
    if (input.reportType === "fees") {
      const { rows } = await this.feeRows(ctx, caller, {
        academicYearId: input.filters.academicYearId,
        classId: input.filters.classId,
        sectionId: input.filters.sectionId,
        from: input.filters.from,
        to: input.filters.to,
      });
      const sorted = [...rows].sort(
        (a, b) =>
          compareStrings(a.fullName, b.fullName) ||
          compareStrings(a.studentCode, b.studentCode),
      );
      return {
        header: [
          "Student code",
          "Full name",
          "Class",
          "Section",
          "Invoiced",
          "Paid",
          "Outstanding",
        ],
        rows: sorted.map((row) => [
          row.studentCode,
          row.fullName,
          row.className ?? "",
          row.sectionName ?? "",
          row.invoiced,
          row.paid,
          row.outstanding,
        ]),
      };
    }
    const results = await this.resultRows(ctx, schoolId, caller, {
      academicYearId: input.filters.academicYearId,
      classId: input.filters.classId,
      sectionId: input.filters.sectionId,
      examId: input.filters.examId,
      sortBy: "fullName",
      sortOrder: "asc",
    });
    return {
      header: [
        "Exam",
        "Class",
        "Section",
        "Student code",
        "Full name",
        "Total marks",
        "Percentage",
        "Grade",
        "Grade point",
        "Pass",
        "Rank",
      ],
      rows: results.map((row) => [
        row.examName,
        row.className ?? "",
        row.sectionName ?? "",
        row.studentCode,
        row.fullName,
        row.totalMarks,
        row.percentage,
        row.gradeLabel,
        row.gradePoint,
        row.isPass ? "pass" : "fail",
        row.rank === null ? "" : String(row.rank),
      ]),
    };
  }

  private csvStream(
    table: CsvTable,
    hash: ReturnType<typeof createHash>,
  ): Readable {
    return Readable.from(
      (async function* () {
        for await (const chunk of csvChunks(table.header, table.rows)) {
          hash.update(chunk);
          yield chunk;
        }
      })(),
    );
  }

  async createExport(
    ctx: TenantCtx,
    schoolId: string,
    userId: string,
    caller: ReportsCaller,
    input: CreateReportExportInput,
  ): Promise<ReportExport> {
    const table = await this.buildCsvTable(ctx, schoolId, caller, input);
    if (table.rows.length > REPORT_EXPORT_ROW_LIMIT) {
      throw new AppError(
        "VALIDATION_ERROR",
        `This export would contain more than ${REPORT_EXPORT_ROW_LIMIT} rows. Narrow your filters.`,
        {
          fieldErrors: {
            filters: `Narrow your filters — exports are limited to ${REPORT_EXPORT_ROW_LIMIT} rows.`,
          },
        },
      );
    }
    const key = newExportStorageKey();
    const hash = createHash("sha256");
    const expiresAt = new Date(
      Date.now() + REPORT_EXPORT_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );
    const createdAt = new Date();
    const fileName = `${input.reportType}-report-${createdAt
      .toISOString()
      .slice(0, 10)}.csv`;
    try {
      const bytes = await this.storage.put(key, this.csvStream(table, hash));
      if (bytes <= 0) throw new Error("empty export");
      const checksum = new Uint8Array(hash.digest());
      const row = await this.repo.createExportWithFile(ctx, schoolId, userId, {
        reportType: input.reportType,
        filters: compactFilters(
          input.filters as unknown as Record<string, unknown>,
        ),
        rowCount: table.rows.length,
        expiresAt,
        file: {
          storageKey: key,
          originalName: fileName,
          mimeType: "text/csv",
          bytes: BigInt(bytes),
          checksumSha256: checksum as Uint8Array<ArrayBuffer>,
          uploadedById: userId,
        },
      });
      await this.audit.record({
        action: "report.exported",
        targetType: "report_export",
        targetId: row.id,
        summary: {
          reportType: input.reportType,
          rowCount: table.rows.length,
        },
      });
      return toReportExport(row);
    } catch (error) {
      await this.storage.remove(key).catch(() => undefined);
      throw error;
    }
  }

  async listExports(
    ctx: TenantCtx,
    schoolId: string,
    query: ReportExportListQuery,
  ): Promise<ReportExportList> {
    const { rows, total } = await this.repo.listExports(ctx, schoolId, {
      page: query.page,
      pageSize: query.pageSize,
      sortBy: query.sortBy,
      sortOrder: query.sortBy === undefined ? "desc" : query.sortOrder,
      reportType: query.reportType,
    });
    return {
      items: rows.map(toReportExport),
      ...buildPageMeta(total, query.page, query.pageSize),
    };
  }

  async downloadExport(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
  ): Promise<{
    stream: NodeJS.ReadableStream;
    bytes: number;
    mimeType: string;
    fileName: string;
    reportType: string;
  }> {
    const found = await this.repo.findExportFile(ctx, schoolId, id);
    if (
      found === null ||
      found.file === null ||
      found.export.status !== "ready"
    ) {
      throw new AppError("NOT_FOUND");
    }
    if (
      found.export.expiresAt !== null &&
      found.export.expiresAt.getTime() <= Date.now()
    ) {
      await this.repo.markExportExpired(ctx, schoolId, id);
      throw new AppError("NOT_FOUND");
    }
    const stored = await this.storage.open(found.file.storageKey);
    if (stored === null) throw new AppError("NOT_FOUND");
    await this.audit.record({
      action: "report.export_downloaded",
      targetType: "report_export",
      targetId: id,
      summary: { reportType: found.export.reportType },
    });
    return {
      stream: stored.stream,
      bytes: stored.bytes,
      mimeType: "text/csv; charset=utf-8",
      fileName: found.file.originalName ?? `${found.export.reportType}.csv`,
      reportType: found.export.reportType,
    };
  }
}
