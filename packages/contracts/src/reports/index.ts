import { z } from "zod";
import { IsoDateSchema } from "../academics/index.js";
import {
  exportStatusSchema,
  genderSchema,
  personStatusSchema,
} from "../enums/index.js";
import {
  PageQuerySchema,
  PageMetaSchema,
  paginatedSchema,
} from "../pagination/index.js";

/**
 * Reports & CSV exports contracts (P13-01/P13-02, US-063, AppFlow §5.10).
 * Four report types: students, attendance summary, fee collection &
 * outstanding, result summary. Every preview is paginated and carries a
 * `totals` object computed from the same filtered dataset so totals always
 * reconcile with the detail rows. Money/percentage values travel as decimal
 * strings (never floats) and dates as `YYYY-MM-DD`.
 */

export const REPORT_TYPES = [
  "students",
  "attendance",
  "fees",
  "results",
] as const;
export const ReportTypeSchema = z.enum(REPORT_TYPES);
export type ReportType = z.infer<typeof ReportTypeSchema>;

/** Maximum number of data rows a single CSV export may contain (S-11). */
export const REPORT_EXPORT_ROW_LIMIT = 5000;

/** Days an export file stays downloadable (AppFlow §5.10 history). */
export const REPORT_EXPORT_RETENTION_DAYS = 30;

const uuidOptional = z.string().uuid().optional();

// ---------------------------------------------------------------------------
// Shared filters
// ---------------------------------------------------------------------------

const ReportScopeFilters = {
  academicYearId: uuidOptional,
  classId: uuidOptional,
  sectionId: uuidOptional,
};

const DateRangeFilters = {
  from: IsoDateSchema.optional(),
  to: IsoDateSchema.optional(),
};

export const ReportSearchSchema = z
  .string()
  .trim()
  .min(2, "Use at least 2 characters.")
  .max(100, "Use at most 100 characters.");

export const StudentReportFiltersSchema = z.strictObject({
  ...ReportScopeFilters,
  status: personStatusSchema.optional(),
  search: ReportSearchSchema.optional(),
});
export type StudentReportFilters = z.infer<typeof StudentReportFiltersSchema>;

export const AttendanceReportFiltersSchema = z.strictObject({
  ...ReportScopeFilters,
  ...DateRangeFilters,
});
export type AttendanceReportFilters = z.infer<
  typeof AttendanceReportFiltersSchema
>;

export const FeeReportFiltersSchema = z.strictObject({
  ...ReportScopeFilters,
  ...DateRangeFilters,
});
export type FeeReportFilters = z.infer<typeof FeeReportFiltersSchema>;

export const ResultReportFiltersSchema = z.strictObject({
  ...ReportScopeFilters,
  examId: uuidOptional,
});
export type ResultReportFilters = z.infer<typeof ResultReportFiltersSchema>;

// ---------------------------------------------------------------------------
// Preview queries + rows
// ---------------------------------------------------------------------------

const pageShape = PageMetaSchema.shape;

// Students -------------------------------------------------------------------

export const STUDENT_REPORT_SORT_FIELDS = [
  "fullName",
  "studentCode",
  "admittedOn",
] as const;

export const StudentReportQuerySchema = PageQuerySchema(
  STUDENT_REPORT_SORT_FIELDS,
).extend({
  ...ReportScopeFilters,
  status: personStatusSchema.optional(),
});
export type StudentReportQuery = z.infer<typeof StudentReportQuerySchema>;

export const StudentReportRowSchema = z.strictObject({
  studentId: z.string().uuid(),
  studentCode: z.string(),
  fullName: z.string(),
  gender: genderSchema,
  dateOfBirth: z.string().nullable(),
  status: personStatusSchema,
  admittedOn: z.string().nullable(),
  className: z.string().nullable(),
  sectionName: z.string().nullable(),
  rollNo: z.number().int().nullable(),
  guardianName: z.string().nullable(),
  guardianPhone: z.string().nullable(),
});
export type StudentReportRow = z.infer<typeof StudentReportRowSchema>;

export const StudentReportTotalsSchema = z.strictObject({
  students: z.number().int().min(0),
  active: z.number().int().min(0),
  inactive: z.number().int().min(0),
  graduated: z.number().int().min(0),
  transferred: z.number().int().min(0),
});
export type StudentReportTotals = z.infer<typeof StudentReportTotalsSchema>;

export const StudentReportSchema = z.strictObject({
  items: z.array(StudentReportRowSchema),
  ...pageShape,
  totals: StudentReportTotalsSchema,
});
export type StudentReport = z.infer<typeof StudentReportSchema>;

// Attendance summary ---------------------------------------------------------

export const ATTENDANCE_REPORT_SORT_FIELDS = [
  "fullName",
  "studentCode",
  "percentage",
] as const;

export const AttendanceReportQuerySchema = PageQuerySchema(
  ATTENDANCE_REPORT_SORT_FIELDS,
).extend({
  ...ReportScopeFilters,
  ...DateRangeFilters,
});
export type AttendanceReportQuery = z.infer<typeof AttendanceReportQuerySchema>;

export const AttendanceReportRowSchema = z.strictObject({
  studentId: z.string().uuid(),
  studentCode: z.string(),
  fullName: z.string(),
  className: z.string().nullable(),
  sectionName: z.string().nullable(),
  sessions: z.number().int().min(0),
  present: z.number().int().min(0),
  absent: z.number().int().min(0),
  late: z.number().int().min(0),
  excused: z.number().int().min(0),
  total: z.number().int().min(0),
  percentage: z.string(),
});
export type AttendanceReportRow = z.infer<typeof AttendanceReportRowSchema>;

export const AttendanceReportTotalsSchema = z.strictObject({
  students: z.number().int().min(0),
  sessions: z.number().int().min(0),
  present: z.number().int().min(0),
  absent: z.number().int().min(0),
  late: z.number().int().min(0),
  excused: z.number().int().min(0),
  total: z.number().int().min(0),
  percentage: z.string(),
});
export type AttendanceReportTotals = z.infer<
  typeof AttendanceReportTotalsSchema
>;

export const AttendanceReportSchema = z.strictObject({
  items: z.array(AttendanceReportRowSchema),
  ...pageShape,
  totals: AttendanceReportTotalsSchema,
});
export type AttendanceReport = z.infer<typeof AttendanceReportSchema>;

// Fee collection & outstanding ----------------------------------------------

export const FEE_REPORT_SORT_FIELDS = [
  "fullName",
  "studentCode",
  "invoiced",
  "paid",
  "outstanding",
] as const;

export const FeeReportQuerySchema = PageQuerySchema(
  FEE_REPORT_SORT_FIELDS,
).extend({
  ...ReportScopeFilters,
  ...DateRangeFilters,
});
export type FeeReportQuery = z.infer<typeof FeeReportQuerySchema>;

export const FeeReportRowSchema = z.strictObject({
  studentId: z.string().uuid(),
  studentCode: z.string(),
  fullName: z.string(),
  className: z.string().nullable(),
  sectionName: z.string().nullable(),
  invoiced: z.string(),
  paid: z.string(),
  outstanding: z.string(),
});
export type FeeReportRow = z.infer<typeof FeeReportRowSchema>;

export const FeeReportTotalsSchema = z.strictObject({
  students: z.number().int().min(0),
  invoiced: z.string(),
  paid: z.string(),
  outstanding: z.string(),
});
export type FeeReportTotals = z.infer<typeof FeeReportTotalsSchema>;

export const FeeReportSchema = z.strictObject({
  items: z.array(FeeReportRowSchema),
  ...pageShape,
  totals: FeeReportTotalsSchema,
});
export type FeeReport = z.infer<typeof FeeReportSchema>;

// Result summary -------------------------------------------------------------

export const RESULT_REPORT_SORT_FIELDS = [
  "fullName",
  "studentCode",
  "percentage",
  "totalMarks",
  "rank",
] as const;

export const ResultReportQuerySchema = PageQuerySchema(
  RESULT_REPORT_SORT_FIELDS,
).extend({
  ...ReportScopeFilters,
  examId: uuidOptional,
});
export type ResultReportQuery = z.infer<typeof ResultReportQuerySchema>;

export const ResultSummaryRowSchema = z.strictObject({
  resultId: z.string().uuid(),
  examId: z.string().uuid(),
  examName: z.string(),
  className: z.string().nullable(),
  sectionName: z.string().nullable(),
  studentId: z.string().uuid(),
  studentCode: z.string(),
  fullName: z.string(),
  totalMarks: z.string(),
  percentage: z.string(),
  gradeLabel: z.string(),
  gradePoint: z.string(),
  isPass: z.boolean(),
  rank: z.number().int().nullable(),
});
export type ResultSummaryRow = z.infer<typeof ResultSummaryRowSchema>;

export const ResultReportTotalsSchema = z.strictObject({
  results: z.number().int().min(0),
  passed: z.number().int().min(0),
  failed: z.number().int().min(0),
  averagePercentage: z.string(),
});
export type ResultReportTotals = z.infer<typeof ResultReportTotalsSchema>;

export const ResultReportSchema = z.strictObject({
  items: z.array(ResultSummaryRowSchema),
  ...pageShape,
  totals: ResultReportTotalsSchema,
});
export type ResultReport = z.infer<typeof ResultReportSchema>;

// ---------------------------------------------------------------------------
// Exports (P13-02)
// ---------------------------------------------------------------------------

/**
 * Export create payload (Idempotency-Key required, WF-02). `filters` is the
 * strict filter object of the chosen report type — unknown keys are rejected
 * (S-04) and `schoolId` is never accepted from the client (S-03).
 */
export const CreateReportExportSchema = z.discriminatedUnion("reportType", [
  z.strictObject({
    reportType: z.literal("students"),
    filters: StudentReportFiltersSchema,
  }),
  z.strictObject({
    reportType: z.literal("attendance"),
    filters: AttendanceReportFiltersSchema,
  }),
  z.strictObject({
    reportType: z.literal("fees"),
    filters: FeeReportFiltersSchema,
  }),
  z.strictObject({
    reportType: z.literal("results"),
    filters: ResultReportFiltersSchema,
  }),
]);
export type CreateReportExportInput = z.infer<typeof CreateReportExportSchema>;

export const ReportExportSchema = z.strictObject({
  id: z.string().uuid(),
  reportType: ReportTypeSchema,
  status: exportStatusSchema,
  rowCount: z.number().int().min(0).nullable(),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  /** True while the file can still be downloaded (ready + not expired). */
  downloadAvailable: z.boolean(),
});
export type ReportExport = z.infer<typeof ReportExportSchema>;

export const REPORT_EXPORT_SORT_FIELDS = ["createdAt", "reportType"] as const;

export const ReportExportListQuerySchema = PageQuerySchema(
  REPORT_EXPORT_SORT_FIELDS,
).extend({
  reportType: ReportTypeSchema.optional(),
});
export type ReportExportListQuery = z.infer<typeof ReportExportListQuerySchema>;

export const ReportExportListSchema = paginatedSchema(ReportExportSchema);
export type ReportExportList = z.infer<typeof ReportExportListSchema>;
