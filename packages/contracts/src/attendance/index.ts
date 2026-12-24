import { z } from "zod";
import { IsoDateSchema } from "../academics/index.js";
import {
  attendanceSessionStatusSchema,
  attendanceStatusSchema,
} from "../enums/index.js";
import { PageQuerySchema, paginatedSchema } from "../pagination/index.js";

/**
 * Attendance contracts (P9-02, 05_Schema §3.6, US-030/US-031).
 * Strict objects; `schoolId` is never accepted from client input (S-03).
 * The attendance percentage is always computed server-side.
 */

export const ATTENDANCE_NOTE_MAX_LENGTH = 200;
export const REASON_MIN_LENGTH = 3;
export const REASON_MAX_LENGTH = 200;

export const AttendanceNoteSchema = z
  .string()
  .trim()
  .max(
    ATTENDANCE_NOTE_MAX_LENGTH,
    "Use at most 200 characters for the note.",
  );

export const AttendanceReasonSchema = z
  .string()
  .trim()
  .min(REASON_MIN_LENGTH, "Enter a reason (at least 3 characters).")
  .max(REASON_MAX_LENGTH, "Use at most 200 characters.");

export const ATTENDANCE_SORT_FIELDS = ["sessionDate", "createdAt"] as const;
export type AttendanceSortField = (typeof ATTENDANCE_SORT_FIELDS)[number];

/** Counts shown in the top bar of the take screen (AppFlow §5.6). */
export const AttendanceCountsSchema = z.strictObject({
  present: z.number().int().min(0),
  absent: z.number().int().min(0),
  late: z.number().int().min(0),
  excused: z.number().int().min(0),
  total: z.number().int().min(0),
});
export type AttendanceCounts = z.infer<typeof AttendanceCountsSchema>;

/** One roster student with the current record of the session (if any). */
export const AttendanceRosterEntrySchema = z.strictObject({
  studentId: z.string().uuid(),
  studentCode: z.string(),
  fullName: z.string(),
  rollNo: z.number().int().nullable(),
  enrollmentId: z.string().uuid(),
  /** `null` when the student has no record saved yet. */
  status: attendanceStatusSchema.nullable(),
  note: z.string().nullable(),
});
export type AttendanceRosterEntry = z.infer<typeof AttendanceRosterEntrySchema>;

export const AttendanceSessionSchema = z.strictObject({
  id: z.string().uuid(),
  academicYearId: z.string().uuid(),
  academicYearName: z.string(),
  classId: z.string().uuid(),
  className: z.string(),
  sectionId: z.string().uuid(),
  sectionName: z.string(),
  subjectId: z.string().uuid().nullable(),
  subjectName: z.string().nullable(),
  periodNo: z.number().int().min(0).nullable(),
  sessionDate: z.string(),
  status: attendanceSessionStatusSchema,
  takenById: z.string().uuid(),
  takenByName: z.string(),
  finalizedAt: z.string().nullable(),
  finalizedByName: z.string().nullable(),
  reopenedReason: z.string().nullable(),
  version: z.number().int().min(1),
  createdAt: z.string(),
  counts: AttendanceCountsSchema,
  /** Server-computed for the caller: may they edit records right now? */
  canEdit: z.boolean(),
  /** When the teacher edit window closes (null while draft / no finalize). */
  editWindowEndsAt: z.string().nullable(),
});
export type AttendanceSession = z.infer<typeof AttendanceSessionSchema>;

export const AttendanceSessionListSchema = paginatedSchema(
  AttendanceSessionSchema,
);
export type AttendanceSessionList = z.infer<
  typeof AttendanceSessionListSchema
>;

export const AttendanceSessionDetailSchema = AttendanceSessionSchema.extend({
  /** Students actively enrolled in the session's section for its year. */
  roster: z.array(AttendanceRosterEntrySchema),
});
export type AttendanceSessionDetail = z.infer<
  typeof AttendanceSessionDetailSchema
>;

export const AttendanceSessionListQuerySchema = PageQuerySchema(
  ATTENDANCE_SORT_FIELDS,
).extend({
  dateFrom: IsoDateSchema.optional(),
  dateTo: IsoDateSchema.optional(),
  academicYearId: z.string().uuid().optional(),
  classId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
  subjectId: z.string().uuid().optional(),
  status: attendanceSessionStatusSchema.optional(),
});
export type AttendanceSessionListQuery = z.infer<
  typeof AttendanceSessionListQuerySchema
>;

/**
 * Create-or-open a session for a slot (AppFlow §5.6: "If a session already
 * exists for the key → opens it (never creates a second)"). `academicYearId`
 * defaults to the school's current academic year.
 */
export const OpenAttendanceSessionSchema = z.strictObject({
  academicYearId: z.string().uuid().optional(),
  classId: z.string().uuid(),
  sectionId: z.string().uuid(),
  subjectId: z.string().uuid().optional(),
  periodNo: z.number().int().min(0).max(20).optional(),
  sessionDate: IsoDateSchema,
});
export type OpenAttendanceSessionInput = z.infer<
  typeof OpenAttendanceSessionSchema
>;

export const AttendanceRecordInputSchema = z.strictObject({
  studentId: z.string().uuid(),
  status: attendanceStatusSchema,
  note: AttendanceNoteSchema.optional(),
});
export type AttendanceRecordInput = z.infer<
  typeof AttendanceRecordInputSchema
>;

export const BULK_RECORDS_MAX = 200;

/**
 * Bulk upsert of a session's records ("mark all present, then exceptions").
 * Editing a finalized session outside the edit window needs a `reason` and is
 * reserved to the School Admin (D-5).
 */
export const BulkUpsertRecordsSchema = z.strictObject({
  records: z
    .array(AttendanceRecordInputSchema)
    .min(1, "Submit at least one record.")
    .max(BULK_RECORDS_MAX, "Too many records in one request."),
  reason: AttendanceReasonSchema.optional(),
});
export type BulkUpsertRecordsInput = z.infer<typeof BulkUpsertRecordsSchema>;

export const ReopenAttendanceSessionSchema = z.strictObject({
  reason: AttendanceReasonSchema,
});
export type ReopenAttendanceSessionInput = z.infer<
  typeof ReopenAttendanceSessionSchema
>;

// ---------------------------------------------------------------------------
// Summary (US-031) — server-side percentage (P9-03)
// ---------------------------------------------------------------------------

export const AttendanceSummaryQuerySchema = z.strictObject({
  dateFrom: IsoDateSchema,
  dateTo: IsoDateSchema,
  academicYearId: z.string().uuid().optional(),
  classId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
});
export type AttendanceSummaryQuery = z.infer<
  typeof AttendanceSummaryQuerySchema
>;

export const AttendanceSummaryCountsSchema = z.strictObject({
  sessions: z.number().int().min(0),
  present: z.number().int().min(0),
  absent: z.number().int().min(0),
  late: z.number().int().min(0),
  excused: z.number().int().min(0),
  /** `0`–`100` with two decimals; computed server-side only. */
  percentage: z.number().min(0).max(100),
});
export type AttendanceSummaryCounts = z.infer<
  typeof AttendanceSummaryCountsSchema
>;

export const AttendanceClassSummarySchema =
  AttendanceSummaryCountsSchema.extend({
    classId: z.string().uuid(),
    className: z.string(),
  });
export type AttendanceClassSummary = z.infer<typeof AttendanceClassSummarySchema>;

export const AttendanceStudentSummarySchema =
  AttendanceSummaryCountsSchema.extend({
    studentId: z.string().uuid(),
    studentCode: z.string(),
    fullName: z.string(),
    className: z.string(),
    sectionName: z.string(),
  });
export type AttendanceStudentSummary = z.infer<
  typeof AttendanceStudentSummarySchema
>;

export const AttendanceSummarySchema = z.strictObject({
  dateFrom: z.string(),
  dateTo: z.string(),
  cancelledSessionsCounted: z.boolean(),
  totals: AttendanceSummaryCountsSchema,
  byClass: z.array(AttendanceClassSummarySchema),
  byStudent: z.array(AttendanceStudentSummarySchema),
});
export type AttendanceSummary = z.infer<typeof AttendanceSummarySchema>;
