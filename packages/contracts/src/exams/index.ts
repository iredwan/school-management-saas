import { z } from "zod";
import { IsoDateSchema, QueryBooleanSchema } from "../academics/index.js";
import { examStatusSchema, markStatusSchema } from "../enums/index.js";
import { PageQuerySchema, paginatedSchema } from "../pagination/index.js";
import type { ExamStatus, MarkStatus } from "../enums/index.js";
export type { ExamStatus, MarkStatus };
export { examStatusSchema, markStatusSchema };

/**
 * Exams & results contracts (P11-02..P11-06, 05_Schema §3.8, US-050..US-052).
 * Strict objects; `schoolId` is never accepted from client input (S-03).
 * Marks, percentages and grade points are decimal strings; all grade
 * calculation happens server-side (deterministic, snapshot-protected).
 */

/** Marks string (numeric(6,2)): up to 4 integer digits, at most 2 decimals. */
export const MarksStringSchema = z
  .string()
  .trim()
  .regex(/^\d{1,4}(\.\d{1,2})?$/, "Enter marks with up to 2 decimals.");

/** Percentage string (numeric(5,2)) between 0 and 100. */
export const PercentStringSchema = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, "Enter a percentage with up to 2 decimals.")
  .refine((value) => Number(value) <= 100, {
    message: "The percentage cannot exceed 100.",
  });

/** Grade point string (numeric(3,2)) between 0 and 9.99. */
export const GradePointStringSchema = z
  .string()
  .trim()
  .regex(/^\d{1,2}(\.\d{1,2})?$/, "Enter a grade point with up to 2 decimals.")
  .refine((value) => Number(value) <= 9.99, {
    message: "The grade point cannot exceed 9.99.",
  });

function compareDecimals(a: string, b: string): number {
  const scaled = (value: string): number => Math.round(Number(value) * 100);
  return scaled(a) - scaled(b);
}

// ---------------------------------------------------------------------------
// Grading scales (P11-02)
// ---------------------------------------------------------------------------

export const GradingBandSchema = z.strictObject({
  id: z.string().uuid(),
  minPercent: z.string(),
  maxPercent: z.string(),
  gradeLabel: z.string(),
  gradePoint: z.string(),
  isPass: z.boolean(),
});
export type GradingBand = z.infer<typeof GradingBandSchema>;

export const GradingScaleSchema = z.strictObject({
  id: z.string().uuid(),
  name: z.string(),
  isDefault: z.boolean(),
  bands: z.array(GradingBandSchema),
  version: z.number().int().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type GradingScale = z.infer<typeof GradingScaleSchema>;

export const GradingScaleListSchema = z.strictObject({
  items: z.array(GradingScaleSchema),
});
export type GradingScaleList = z.infer<typeof GradingScaleListSchema>;

export const GradingBandInputSchema = z
  .strictObject({
    minPercent: PercentStringSchema,
    maxPercent: PercentStringSchema,
    gradeLabel: z.string().trim().min(1).max(10),
    gradePoint: GradePointStringSchema,
    isPass: z.boolean(),
  })
  .refine((band) => compareDecimals(band.minPercent, band.maxPercent) <= 0, {
    message: "The minimum percentage cannot exceed the maximum.",
    path: ["maxPercent"],
  });
export type GradingBandInput = z.infer<typeof GradingBandInputSchema>;

const GradingBandsSchema = z
  .array(GradingBandInputSchema)
  .min(1, "Add at least one grade band.")
  .max(20, "Use at most 20 grade bands.");

export const CreateGradingScaleSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  isDefault: z.boolean().optional(),
  bands: GradingBandsSchema,
});
export type CreateGradingScaleInput = z.infer<typeof CreateGradingScaleSchema>;

export const UpdateGradingScaleSchema = z.strictObject({
  name: z.string().trim().min(1).max(100).optional(),
  isDefault: z.boolean().optional(),
  bands: GradingBandsSchema.optional(),
  version: z.number().int().min(1),
});
export type UpdateGradingScaleInput = z.infer<typeof UpdateGradingScaleSchema>;

// ---------------------------------------------------------------------------
// Exams (P11-02)
// ---------------------------------------------------------------------------

export const ExamSubjectSchema = z.strictObject({
  id: z.string().uuid(),
  subjectId: z.string().uuid(),
  subjectName: z.string(),
  subjectCode: z.string(),
  maxMarks: z.string(),
  passMarks: z.string(),
  examDate: z.string().nullable(),
});
export type ExamSubject = z.infer<typeof ExamSubjectSchema>;

export const ExamSubjectInputSchema = z
  .strictObject({
    subjectId: z.string().uuid(),
    maxMarks: MarksStringSchema.refine((value) => Number(value) > 0, {
      message: "Maximum marks must be greater than zero.",
    }),
    passMarks: MarksStringSchema,
    examDate: IsoDateSchema.optional(),
  })
  .refine((input) => compareDecimals(input.passMarks, input.maxMarks) <= 0, {
    message: "Pass marks cannot exceed the maximum marks.",
    path: ["passMarks"],
  });
export type ExamSubjectInput = z.infer<typeof ExamSubjectInputSchema>;

export const EXAM_SORT_FIELDS = [
  "name",
  "startsOn",
  "status",
  "createdAt",
] as const;

export const ExamListQuerySchema = PageQuerySchema(EXAM_SORT_FIELDS).extend({
  academicYearId: z.string().uuid().optional(),
  classId: z.string().uuid().optional(),
  status: examStatusSchema.optional(),
});
export type ExamListQuery = z.infer<typeof ExamListQuerySchema>;

export const ExamSchema = z.strictObject({
  id: z.string().uuid(),
  academicYearId: z.string().uuid(),
  academicYearName: z.string(),
  classId: z.string().uuid(),
  className: z.string(),
  name: z.string(),
  gradingScaleId: z.string().uuid(),
  gradingScaleName: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  status: examStatusSchema,
  publishedAt: z.string().nullable(),
  publishedByName: z.string().nullable(),
  subjects: z.array(ExamSubjectSchema),
  version: z.number().int().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Exam = z.infer<typeof ExamSchema>;

export const ExamListSchema = paginatedSchema(ExamSchema);
export type ExamList = z.infer<typeof ExamListSchema>;

export const CreateExamSchema = z
  .strictObject({
    academicYearId: z.string().uuid(),
    classId: z.string().uuid(),
    name: z.string().trim().min(1).max(120),
    gradingScaleId: z.string().uuid(),
    startsOn: IsoDateSchema,
    endsOn: IsoDateSchema,
    subjects: z
      .array(ExamSubjectInputSchema)
      .min(1, "Add at least one subject.")
      .max(30),
  })
  .refine((input) => input.startsOn <= input.endsOn, {
    message: "The start date must be on or before the end date.",
    path: ["endsOn"],
  });
export type CreateExamInput = z.infer<typeof CreateExamSchema>;

export const UpdateExamSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(120).optional(),
    gradingScaleId: z.string().uuid().optional(),
    startsOn: IsoDateSchema.optional(),
    endsOn: IsoDateSchema.optional(),
    subjects: z.array(ExamSubjectInputSchema).min(1).max(30).optional(),
    version: z.number().int().min(1),
  })
  .refine(
    (input) =>
      input.startsOn === undefined ||
      input.endsOn === undefined ||
      input.startsOn <= input.endsOn,
    {
      message: "The start date must be on or before the end date.",
      path: ["endsOn"],
    },
  );
export type UpdateExamInput = z.infer<typeof UpdateExamSchema>;

/** Manual status moves allowed by the exam state machine (AppFlow §5.8). */
export const EXAM_STATUS_TARGETS = [
  "marks_entry",
  "preview",
  "published",
] as const;
export const UpdateExamStatusSchema = z.strictObject({
  status: z.enum(EXAM_STATUS_TARGETS),
});
export type UpdateExamStatusInput = z.infer<typeof UpdateExamStatusSchema>;

// ---------------------------------------------------------------------------
// Marks entry (P11-03)
// ---------------------------------------------------------------------------

export const MarkRowSchema = z.strictObject({
  id: z.string().uuid(),
  examSubjectId: z.string().uuid(),
  studentId: z.string().uuid(),
  status: markStatusSchema,
  marksObtained: z.string().nullable(),
  enteredByName: z.string(),
  version: z.number().int().min(1),
});
export type MarkRow = z.infer<typeof MarkRowSchema>;

export const MarksRosterStudentSchema = z.strictObject({
  studentId: z.string().uuid(),
  studentCode: z.string(),
  fullName: z.string(),
  enrollmentId: z.string().uuid(),
  rollNo: z.number().int().nullable(),
  sectionId: z.string().uuid().nullable(),
  sectionName: z.string().nullable(),
});
export type MarksRosterStudent = z.infer<typeof MarksRosterStudentSchema>;

export const MarksGridSchema = z.strictObject({
  examId: z.string().uuid(),
  examName: z.string(),
  examStatus: examStatusSchema,
  academicYearId: z.string().uuid(),
  academicYearName: z.string(),
  classId: z.string().uuid(),
  className: z.string(),
  gradingScaleName: z.string(),
  subjects: z.array(ExamSubjectSchema),
  students: z.array(MarksRosterStudentSchema),
  marks: z.array(MarkRowSchema),
});
export type MarksGrid = z.infer<typeof MarksGridSchema>;

export const MarksEntryRowSchema = z
  .strictObject({
    examSubjectId: z.string().uuid(),
    studentId: z.string().uuid(),
    status: markStatusSchema,
    marksObtained: MarksStringSchema.nullable().optional(),
    /** Current row version for optimistic concurrency (absent = new row). */
    version: z.number().int().min(1).optional(),
  })
  .superRefine((row, ctx) => {
    if (row.status === "present") {
      if (row.marksObtained === undefined || row.marksObtained === null) {
        ctx.addIssue({
          code: "custom",
          message: "Enter marks for a present student.",
          path: ["marksObtained"],
        });
      }
    } else if (row.marksObtained !== undefined && row.marksObtained !== null) {
      ctx.addIssue({
        code: "custom",
        message: "Only present marks carry a numeric value.",
        path: ["marksObtained"],
      });
    }
  });
export type MarksEntryRow = z.infer<typeof MarksEntryRowSchema>;

export const SaveMarksSchema = z.strictObject({
  rows: z.array(MarksEntryRowSchema).min(1).max(2000),
});
export type SaveMarksInput = z.infer<typeof SaveMarksSchema>;

export const SaveMarksResultSchema = z.strictObject({
  saved: z.array(MarkRowSchema),
});
export type SaveMarksResult = z.infer<typeof SaveMarksResultSchema>;

// ---------------------------------------------------------------------------
// Results (P11-04..P11-06)
// ---------------------------------------------------------------------------

export const ResultRowSchema = z.strictObject({
  id: z.string().uuid(),
  examId: z.string().uuid(),
  examName: z.string(),
  examStatus: examStatusSchema,
  academicYearId: z.string().uuid(),
  academicYearName: z.string(),
  classId: z.string().uuid(),
  className: z.string(),
  sectionId: z.string().uuid().nullable(),
  sectionName: z.string().nullable(),
  studentId: z.string().uuid(),
  studentCode: z.string(),
  studentName: z.string(),
  enrollmentId: z.string().uuid(),
  totalMarks: z.string(),
  percentage: z.string(),
  gradeLabel: z.string(),
  gradePoint: z.string(),
  isPass: z.boolean(),
  rank: z.number().int().nullable(),
  publishedAt: z.string().nullable(),
  calculatedAt: z.string(),
});
export type ResultRow = z.infer<typeof ResultRowSchema>;

export const RESULT_SORT_FIELDS = [
  "percentage",
  "totalMarks",
  "studentName",
  "createdAt",
] as const;

export const ResultListQuerySchema = PageQuerySchema(RESULT_SORT_FIELDS).extend(
  {
    examId: z.string().uuid().optional(),
    academicYearId: z.string().uuid().optional(),
    classId: z.string().uuid().optional(),
    sectionId: z.string().uuid().optional(),
    subjectId: z.string().uuid().optional(),
    published: QueryBooleanSchema.optional(),
  },
);
export type ResultListQuery = z.infer<typeof ResultListQuerySchema>;

export const ResultListSchema = paginatedSchema(ResultRowSchema);
export type ResultList = z.infer<typeof ResultListSchema>;

export const ResultPreviewSchema = z.strictObject({
  examId: z.string().uuid(),
  examName: z.string(),
  examStatus: examStatusSchema,
  gradingScaleName: z.string(),
  results: z.array(ResultRowSchema),
  missingMarks: z.number().int().min(0),
  studentsWithoutMarks: z.number().int().min(0),
});
export type ResultPreview = z.infer<typeof ResultPreviewSchema>;

// ---------------------------------------------------------------------------
// Published-result corrections (P11-05)
// ---------------------------------------------------------------------------

export const CorrectResultSchema = z
  .strictObject({
    examSubjectId: z.string().uuid(),
    status: markStatusSchema,
    marksObtained: MarksStringSchema.nullable().optional(),
    reason: z
      .string()
      .trim()
      .min(5, "Enter a reason (at least 5 characters).")
      .max(300, "Use at most 300 characters."),
    /** Current mark version for optimistic concurrency (optional). */
    version: z.number().int().min(1).optional(),
  })
  .superRefine((input, ctx) => {
    if (input.status === "present") {
      if (input.marksObtained === undefined || input.marksObtained === null) {
        ctx.addIssue({
          code: "custom",
          message: "Enter marks for a present student.",
          path: ["marksObtained"],
        });
      }
    } else if (
      input.marksObtained !== undefined &&
      input.marksObtained !== null
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Only present marks carry a numeric value.",
        path: ["marksObtained"],
      });
    }
  });
export type CorrectResultInput = z.infer<typeof CorrectResultSchema>;

export const ResultCorrectionSchema = z.strictObject({
  id: z.string().uuid(),
  examId: z.string().uuid(),
  studentId: z.string().uuid(),
  examSubjectId: z.string().uuid(),
  subjectName: z.string(),
  oldStatus: markStatusSchema,
  newStatus: markStatusSchema,
  oldMarks: z.string().nullable(),
  newMarks: z.string().nullable(),
  reason: z.string(),
  correctedByName: z.string(),
  createdAt: z.string(),
});
export type ResultCorrection = z.infer<typeof ResultCorrectionSchema>;

export const ResultCorrectionListSchema = z.strictObject({
  items: z.array(ResultCorrectionSchema),
});
export type ResultCorrectionList = z.infer<typeof ResultCorrectionListSchema>;

export const CorrectResultResponseSchema = z.strictObject({
  correction: ResultCorrectionSchema,
  result: ResultRowSchema,
});
export type CorrectResultResponse = z.infer<typeof CorrectResultResponseSchema>;
