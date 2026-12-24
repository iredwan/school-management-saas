import { Inject, Injectable } from "@nestjs/common";
import type {
  CorrectResultInput,
  CorrectResultResponse,
  CreateExamInput,
  CreateGradingScaleInput,
  Exam,
  ExamList,
  ExamListQuery,
  ExamStatus,
  ExamSubject,
  GradingBand,
  GradingBandInput,
  GradingScale,
  GradingScaleList,
  MarkRow,
  MarksGrid,
  ResultCorrection,
  ResultCorrectionList,
  ResultList,
  ResultListQuery,
  ResultRow as ResultRowView,
  Role,
  SaveMarksInput,
  SaveMarksResult,
  UpdateExamInput,
  UpdateExamStatusInput,
  UpdateGradingScaleInput,
} from "@sms/contracts";
import { AuditService } from "../../common/audit/audit.service.js";
import {
  isCheckViolation,
  isExclusionViolation,
  uniqueIndex,
} from "../../common/database/prisma-errors.js";
import { AppError } from "../../common/errors/app-error.js";
import {
  conflict,
  dateOnly,
  toDate,
  validation,
} from "../../common/http/tenant-helpers.js";
import { buildPageResult } from "../../common/pagination/pagination.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import { compareDecimal, normalizeDecimal } from "./decimals.js";
import type { Prisma } from "../../generated/prisma/client.js";
import {
  ExamsRepository,
  type CorrectionRow,
  type ExamRow,
  type MarkRow as MarkRowRecord,
  type ResultRow as ResultRowRecord,
  type ResultUpsertRow,
  type ScaleRow,
} from "./exams.repository.js";
import {
  assignRanks,
  calculateResult,
  type CalcBand,
} from "./result-calculator.js";

export interface ExamsCaller {
  readonly userId: string;
  readonly role?: Role | undefined;
}

/**
 * Exam state machine (AppFlow §5.8): `draft → marks_entry → preview →
 * published`; `preview → marks_entry` re-opens marks entry before publishing.
 * `published` is terminal — changes go through the correction workflow
 * (P11-05). Everything else is an illegal transition (409 CONFLICT).
 */
export const EXAM_TRANSITIONS: Readonly<
  Record<ExamStatus, readonly ExamStatus[]>
> = {
  draft: ["marks_entry"],
  marks_entry: ["preview"],
  preview: ["marks_entry", "published"],
  published: [],
};

export function canTransition(from: ExamStatus, to: ExamStatus): boolean {
  return EXAM_TRANSITIONS[from].includes(to);
}

function toBand(row: ScaleRow["bands"][number]): GradingBand {
  return {
    id: row.id,
    minPercent: normalizeDecimal(row.minPercent.toString()),
    maxPercent: normalizeDecimal(row.maxPercent.toString()),
    gradeLabel: row.gradeLabel,
    gradePoint: normalizeDecimal(row.gradePoint.toString()),
    isPass: row.isPass,
  };
}

function toScale(row: ScaleRow): GradingScale {
  return {
    id: row.id,
    name: row.name,
    isDefault: row.isDefault,
    bands: row.bands.map(toBand),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toExamSubject(row: ExamRow["subjects"][number]): ExamSubject {
  return {
    id: row.id,
    subjectId: row.subjectId,
    subjectName: row.subject.name,
    subjectCode: row.subject.code,
    maxMarks: normalizeDecimal(row.maxMarks.toString()),
    passMarks: normalizeDecimal(row.passMarks.toString()),
    examDate: row.examDate === null ? null : dateOnly(row.examDate),
  };
}

function toExam(row: ExamRow): Exam {
  return {
    id: row.id,
    academicYearId: row.academicYearId,
    academicYearName: row.academicYear.name,
    classId: row.classId,
    className: row.class.name,
    name: row.name,
    gradingScaleId: row.gradingScaleId,
    gradingScaleName: row.gradingScale.name,
    startsOn: dateOnly(row.startsOn),
    endsOn: dateOnly(row.endsOn),
    status: row.status,
    publishedAt:
      row.publishedAt === null ? null : row.publishedAt.toISOString(),
    publishedByName: row.publishedBy?.name ?? null,
    subjects: row.subjects.map(toExamSubject),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toMarkRow(row: MarkRowRecord): MarkRow {
  return {
    id: row.id,
    examSubjectId: row.examSubjectId,
    studentId: row.studentId,
    status: row.status,
    marksObtained:
      row.marksObtained === null
        ? null
        : normalizeDecimal(row.marksObtained.toString()),
    enteredByName: row.enteredBy.name,
    version: row.version,
  };
}

function toResultRow(row: ResultRowRecord): ResultRowView {
  return {
    id: row.id,
    examId: row.examId,
    examName: row.exam.name,
    examStatus: row.exam.status,
    academicYearId: row.exam.academicYearId,
    academicYearName: row.exam.academicYear.name,
    classId: row.exam.classId,
    className: row.exam.class.name,
    sectionId: row.enrollment.sectionId,
    sectionName: row.enrollment.section?.name ?? null,
    studentId: row.studentId,
    studentCode: row.student.studentCode,
    studentName: row.student.fullName,
    enrollmentId: row.enrollmentId,
    totalMarks: normalizeDecimal(row.totalMarks.toString()),
    percentage: normalizeDecimal(row.percentage.toString()),
    gradeLabel: row.gradeLabel,
    gradePoint: normalizeDecimal(row.gradePoint.toString()),
    isPass: row.isPass,
    rank: row.rank,
    publishedAt:
      row.publishedAt === null ? null : row.publishedAt.toISOString(),
    calculatedAt: row.calculatedAt.toISOString(),
  };
}

function toCorrection(row: CorrectionRow): ResultCorrection {
  return {
    id: row.id,
    examId: row.examId,
    studentId: row.studentId,
    examSubjectId: row.examSubjectId,
    subjectName: row.examSubject.subject.name,
    oldStatus: row.oldStatus,
    newStatus: row.newStatus,
    oldMarks:
      row.oldMarks === null ? null : normalizeDecimal(row.oldMarks.toString()),
    newMarks:
      row.newMarks === null ? null : normalizeDecimal(row.newMarks.toString()),
    reason: row.reason,
    correctedByName: row.correctedBy.name,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Reads the frozen band snapshot of a stored result (P11-04/P11-05). */
function parseScaleSnapshot(snapshot: Prisma.JsonValue): CalcBand[] {
  if (!Array.isArray(snapshot)) return [];
  const bands: CalcBand[] = [];
  for (const item of snapshot) {
    if (typeof item !== "object" || item === null) continue;
    const band = item as Record<string, unknown>;
    if (
      typeof band.minPercent !== "string" ||
      typeof band.maxPercent !== "string" ||
      typeof band.gradeLabel !== "string" ||
      typeof band.gradePoint !== "string" ||
      typeof band.isPass !== "boolean"
    ) {
      continue;
    }
    bands.push({
      minPercent: band.minPercent,
      maxPercent: band.maxPercent,
      gradeLabel: band.gradeLabel,
      gradePoint: band.gradePoint,
      isPass: band.isPass,
    });
  }
  return bands;
}

/** True when two bands of one scale overlap (inclusive ranges). */
export function bandsOverlap(
  bands: readonly Pick<GradingBandInput, "minPercent" | "maxPercent">[],
): boolean {
  const sorted = [...bands].sort((a, b) =>
    compareDecimal(a.minPercent, b.minPercent),
  );
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    const current = sorted[index];
    if (previous === undefined || current === undefined) continue;
    if (compareDecimal(current.minPercent, previous.maxPercent) <= 0) {
      return true;
    }
  }
  return false;
}

/**
 * Exams service (P11-02): grading scale management, exam CRUD and the exam
 * status machine. Writes are audited; invalid transitions answer 409.
 */
@Injectable()
export class ExamsService {
  constructor(
    @Inject(ExamsRepository) private readonly repo: ExamsRepository,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  // -------------------------------------------------------------------------
  // Grading scales
  // -------------------------------------------------------------------------

  async listGradingScales(ctx: TenantCtx): Promise<GradingScaleList> {
    const rows = await this.repo.listScales(ctx);
    return { items: rows.map(toScale) };
  }

  private assertBandSet(bands: readonly GradingBandInput[]): void {
    if (bandsOverlap(bands)) {
      throw validation({ bands: "Grade bands cannot overlap." });
    }
  }

  private mapScaleError(error: unknown): unknown {
    if (uniqueIndex(error) !== null) {
      throw validation({
        name: "A grading scale with this name already exists.",
      });
    }
    if (isExclusionViolation(error) || isCheckViolation(error)) {
      throw validation({ bands: "Grade bands cannot overlap." });
    }
    return error;
  }

  async createGradingScale(
    ctx: TenantCtx,
    schoolId: string,
    caller: ExamsCaller,
    input: CreateGradingScaleInput,
  ): Promise<GradingScale> {
    void caller;
    this.assertBandSet(input.bands);
    try {
      const existing = await this.repo.listScales(ctx);
      const isDefault = input.isDefault ?? !existing.some((s) => s.isDefault);
      const id = await this.repo.createScale(ctx, schoolId, {
        name: input.name,
        isDefault,
        bands: input.bands,
      });
      await this.audit.record({
        action: "grading_scale.created",
        targetType: "grading_scale",
        targetId: id,
        summary: { isDefault, bandCount: input.bands.length },
      });
      const row = await this.repo.findScale(ctx, id);
      if (row === null) throw new AppError("NOT_FOUND");
      return toScale(row);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw this.mapScaleError(error);
    }
  }

  async updateGradingScale(
    ctx: TenantCtx,
    schoolId: string,
    caller: ExamsCaller,
    id: string,
    input: UpdateGradingScaleInput,
  ): Promise<GradingScale> {
    void caller;
    if (input.bands !== undefined) this.assertBandSet(input.bands);
    try {
      const updated = await this.repo.updateScale(
        ctx,
        schoolId,
        id,
        {
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.isDefault === undefined
            ? {}
            : { isDefault: input.isDefault }),
        },
        input.bands,
        input.version,
      );
      if (!updated) {
        const existing = await this.repo.findScale(ctx, id);
        if (existing === null) throw new AppError("NOT_FOUND");
        throw conflict("This grading scale was changed by someone else.");
      }
      await this.audit.record({
        action: "grading_scale.updated",
        targetType: "grading_scale",
        targetId: id,
        summary: {
          name: input.name !== undefined,
          isDefault: input.isDefault ?? null,
          bands: input.bands !== undefined,
        },
      });
      const row = await this.repo.findScale(ctx, id);
      if (row === null) throw new AppError("NOT_FOUND");
      return toScale(row);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw this.mapScaleError(error);
    }
  }

  // -------------------------------------------------------------------------
  // Exams
  // -------------------------------------------------------------------------

  async listExams(
    ctx: TenantCtx,
    schoolId: string,
    query: ExamListQuery,
  ): Promise<ExamList> {
    const { rows, total } = await this.repo.listExams(ctx, schoolId, query);
    return buildPageResult(rows.map(toExam), total, query);
  }

  async getExam(ctx: TenantCtx, id: string): Promise<Exam> {
    const row = await this.repo.findExam(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");
    return toExam(row);
  }

  private async assertExamScope(
    ctx: TenantCtx,
    input: {
      academicYearId?: string | undefined;
      classId?: string | undefined;
      gradingScaleId?: string | undefined;
      subjects?: readonly { subjectId: string }[] | undefined;
    },
  ): Promise<void> {
    const fieldErrors: Record<string, string> = {};
    const [year, klass, scale] = await Promise.all([
      input.academicYearId === undefined
        ? Promise.resolve({ id: "" })
        : this.repo.findAcademicYear(ctx, input.academicYearId),
      input.classId === undefined
        ? Promise.resolve({ id: "" })
        : this.repo.findClass(ctx, input.classId),
      input.gradingScaleId === undefined
        ? Promise.resolve({ id: "" })
        : this.repo.findScale(ctx, input.gradingScaleId),
    ]);
    if (input.academicYearId !== undefined && year === null) {
      fieldErrors.academicYearId = "Choose a valid academic year.";
    }
    if (input.classId !== undefined && klass === null) {
      fieldErrors.classId = "Choose a valid class.";
    }
    if (input.gradingScaleId !== undefined && scale === null) {
      fieldErrors.gradingScaleId = "Choose a valid grading scale.";
    }
    if (input.subjects !== undefined) {
      const seen = new Set<string>();
      let duplicate = false;
      for (const subject of input.subjects) {
        if (seen.has(subject.subjectId)) duplicate = true;
        seen.add(subject.subjectId);
      }
      if (duplicate) {
        fieldErrors.subjects = "Each subject may appear only once.";
      } else {
        const found = await Promise.all(
          input.subjects.map((subject) =>
            this.repo.findSubject(ctx, subject.subjectId),
          ),
        );
        if (found.some((row) => row === null)) {
          fieldErrors.subjects = "One of the selected subjects is invalid.";
        }
      }
    }
    if (Object.keys(fieldErrors).length > 0) throw validation(fieldErrors);
  }

  private mapExamError(error: unknown): unknown {
    const index = uniqueIndex(error);
    if (index !== null) {
      throw validation({
        name: "An exam with this name already exists for this class and year.",
      });
    }
    if (isCheckViolation(error)) {
      throw validation({ endsOn: "Check the exam dates and subject marks." });
    }
    return error;
  }

  async createExam(
    ctx: TenantCtx,
    schoolId: string,
    caller: ExamsCaller,
    input: CreateExamInput,
  ): Promise<Exam> {
    void caller;
    await this.assertExamScope(ctx, input);
    try {
      const id = await this.repo.createExam(ctx, schoolId, {
        academicYearId: input.academicYearId,
        classId: input.classId,
        name: input.name,
        gradingScaleId: input.gradingScaleId,
        startsOn: toDate(input.startsOn),
        endsOn: toDate(input.endsOn),
        subjects: input.subjects.map((subject) => ({
          subjectId: subject.subjectId,
          maxMarks: subject.maxMarks,
          passMarks: subject.passMarks,
          ...(subject.examDate === undefined
            ? {}
            : { examDate: subject.examDate }),
        })),
      });
      await this.audit.record({
        action: "exam.created",
        targetType: "exam",
        targetId: id,
        summary: { subjectCount: input.subjects.length },
      });
      const row = await this.repo.findExam(ctx, id);
      if (row === null) throw new AppError("NOT_FOUND");
      return toExam(row);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw this.mapExamError(error);
    }
  }

  async updateExam(
    ctx: TenantCtx,
    schoolId: string,
    caller: ExamsCaller,
    id: string,
    input: UpdateExamInput,
  ): Promise<Exam> {
    void caller;
    const existing = await this.repo.findExam(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    if (existing.status !== "draft") {
      throw conflict("Only a draft exam can be edited.");
    }
    await this.assertExamScope(ctx, {
      ...(input.gradingScaleId === undefined
        ? {}
        : { gradingScaleId: input.gradingScaleId }),
      ...(input.subjects === undefined ? {} : { subjects: input.subjects }),
    });
    if (input.subjects !== undefined) {
      const marks = await this.repo.markCountForExam(ctx, id);
      if (marks > 0) {
        throw conflict("Marks were already entered for this exam.");
      }
    }
    const startsOn =
      input.startsOn === undefined ? undefined : toDate(input.startsOn);
    const endsOn =
      input.endsOn === undefined ? undefined : toDate(input.endsOn);
    const effectiveStart = startsOn ?? existing.startsOn;
    const effectiveEnd = endsOn ?? existing.endsOn;
    if (effectiveStart.getTime() > effectiveEnd.getTime()) {
      throw validation({
        endsOn: "The start date must be on or before the end date.",
      });
    }
    try {
      const updated = await this.repo.updateExam(
        ctx,
        schoolId,
        id,
        {
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.gradingScaleId === undefined
            ? {}
            : { gradingScaleId: input.gradingScaleId }),
          ...(startsOn === undefined ? {} : { startsOn }),
          ...(endsOn === undefined ? {} : { endsOn }),
          ...(input.subjects === undefined
            ? {}
            : {
                subjects: input.subjects.map((subject) => ({
                  subjectId: subject.subjectId,
                  maxMarks: subject.maxMarks,
                  passMarks: subject.passMarks,
                  ...(subject.examDate === undefined
                    ? {}
                    : { examDate: subject.examDate }),
                })),
              }),
        },
        input.version,
      );
      if (!updated) {
        throw conflict("This exam was changed by someone else.");
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw this.mapExamError(error);
    }
    await this.audit.record({
      action: "exam.updated",
      targetType: "exam",
      targetId: id,
      summary: {
        name: input.name !== undefined,
        gradingScaleId: input.gradingScaleId !== undefined,
        subjects: input.subjects !== undefined,
      },
    });
    return this.getExam(ctx, id);
  }

  async updateExamStatus(
    ctx: TenantCtx,
    caller: ExamsCaller,
    id: string,
    input: UpdateExamStatusInput,
  ): Promise<Exam> {
    const existing = await this.repo.findExam(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    const from = existing.status;
    const to = input.status;
    if (!canTransition(from, to)) {
      throw conflict(`An exam cannot move from ${from} to ${to}.`);
    }
    if (ctx.schoolId === undefined) throw new AppError("FORBIDDEN");
    const schoolId = ctx.schoolId;

    if (to === "preview") {
      await this.calculatePreview(ctx, schoolId, existing);
    }
    if (to === "published") {
      const resultCount = await this.repo.countResults(ctx, id);
      const publishedAt = new Date();
      await this.repo.publishResults(ctx, id, publishedAt);
      await this.repo.setExamStatus(ctx, id, {
        status: "published",
        publishedById: caller.userId,
        publishedAt,
      });
      await this.audit.record({
        action: "exam.published",
        targetType: "exam",
        targetId: id,
        summary: { from, to, resultCount },
      });
      return this.getExam(ctx, id);
    }

    await this.repo.setExamStatus(ctx, id, { status: to });
    await this.audit.record({
      action: "exam.status_changed",
      targetType: "exam",
      targetId: id,
      summary: { from, to },
    });
    return this.getExam(ctx, id);
  }

  // -------------------------------------------------------------------------
  // Marks entry (P11-03)
  // -------------------------------------------------------------------------

  /**
   * Which exam subjects may this caller read/write? A teacher is limited to
   * the subjects of their active assignments for the exam's year + class
   * (US-022: teachers only see what they teach); an exam outside the scope
   * answers 403. The School Admin sees every subject.
   */
  private async resolveMarksScope(
    ctx: TenantCtx,
    caller: ExamsCaller,
    exam: ExamRow,
  ): Promise<{ subjects: ExamRow["subjects"]; restricted: boolean }> {
    if (caller.role === "school_admin") {
      return { subjects: exam.subjects, restricted: false };
    }
    if (caller.role !== "teacher") throw new AppError("FORBIDDEN");
    const scopes = await this.repo.listTeacherScopes(ctx, caller.userId);
    const allowed = exam.subjects.filter((subject) =>
      scopes.some(
        (scope) =>
          scope.academicYearId === exam.academicYearId &&
          scope.classId === exam.classId &&
          (scope.subjectId === null || scope.subjectId === subject.subjectId),
      ),
    );
    if (allowed.length === 0) throw new AppError("FORBIDDEN");
    return { subjects: allowed, restricted: true };
  }

  async getMarksGrid(
    ctx: TenantCtx,
    caller: ExamsCaller,
    examId: string,
  ): Promise<MarksGrid> {
    const exam = await this.repo.findExam(ctx, examId);
    if (exam === null) throw new AppError("NOT_FOUND");
    const scope = await this.resolveMarksScope(ctx, caller, exam);
    const allowedIds = new Set(scope.subjects.map((subject) => subject.id));
    const [roster, marks] = await Promise.all([
      this.repo.listRoster(ctx, {
        academicYearId: exam.academicYearId,
        classId: exam.classId,
      }),
      this.repo.listMarksForExam(ctx, examId),
    ]);
    return {
      examId: exam.id,
      examName: exam.name,
      examStatus: exam.status,
      academicYearId: exam.academicYearId,
      academicYearName: exam.academicYear.name,
      classId: exam.classId,
      className: exam.class.name,
      gradingScaleName: exam.gradingScale.name,
      subjects: scope.subjects.map(toExamSubject),
      students: roster.map((row) => ({
        studentId: row.studentId,
        studentCode: row.studentCode,
        fullName: row.fullName,
        enrollmentId: row.enrollmentId,
        rollNo: row.rollNo,
        sectionId: row.sectionId,
        sectionName: row.sectionName,
      })),
      marks: marks
        .filter((mark) => allowedIds.has(mark.examSubjectId))
        .map(toMarkRow),
    };
  }

  async saveMarks(
    ctx: TenantCtx,
    schoolId: string,
    caller: ExamsCaller,
    examId: string,
    input: SaveMarksInput,
  ): Promise<SaveMarksResult> {
    const exam = await this.repo.findExam(ctx, examId);
    if (exam === null) throw new AppError("NOT_FOUND");
    if (exam.status !== "marks_entry") {
      throw conflict(
        "Marks can be entered only while the exam is in marks entry.",
      );
    }
    const scope = await this.resolveMarksScope(ctx, caller, exam);
    const allowedIds = new Set(scope.subjects.map((subject) => subject.id));
    const subjectById = new Map(
      exam.subjects.map((subject) => [subject.id, subject]),
    );
    const roster = await this.repo.listRoster(ctx, {
      academicYearId: exam.academicYearId,
      classId: exam.classId,
    });
    const rosterByStudent = new Map(roster.map((row) => [row.studentId, row]));

    const fieldErrors: Record<string, string> = {};
    const writes: Array<{
      examSubjectId: string;
      studentId: string;
      enrollmentId: string;
      status: "present" | "absent" | "withheld";
      marksObtained: string | null;
      version?: number;
    }> = [];
    let forbidden = false;

    input.rows.forEach((row, index) => {
      const subject = subjectById.get(row.examSubjectId);
      if (subject === undefined) {
        fieldErrors[`rows.${index}.examSubjectId`] = "Unknown exam subject.";
        return;
      }
      if (!allowedIds.has(row.examSubjectId)) {
        forbidden = true;
        return;
      }
      const enrolled = rosterByStudent.get(row.studentId);
      if (enrolled === undefined) {
        fieldErrors[`rows.${index}.studentId`] =
          "The student is not enrolled in this exam's class.";
        return;
      }
      if (row.status === "present") {
        const obtained = row.marksObtained ?? null;
        if (obtained === null) {
          fieldErrors[`rows.${index}.marksObtained`] = "Enter the marks.";
          return;
        }
        if (compareDecimal(obtained, subject.maxMarks.toString()) > 0) {
          fieldErrors[`rows.${index}.marksObtained`] =
            `Marks cannot exceed the maximum (${normalizeDecimal(subject.maxMarks.toString())}).`;
          return;
        }
      }
      writes.push({
        examSubjectId: row.examSubjectId,
        studentId: row.studentId,
        enrollmentId: enrolled.enrollmentId,
        status: row.status,
        marksObtained:
          row.status === "present" && row.marksObtained !== undefined
            ? row.marksObtained
            : null,
        ...(row.version === undefined ? {} : { version: row.version }),
      });
    });

    if (Object.keys(fieldErrors).length > 0) throw validation(fieldErrors);
    if (forbidden) throw new AppError("FORBIDDEN");
    if (writes.length === 0) return { saved: [] };

    let outcome: { saved: MarkRowRecord[]; conflictKeys: string[] };
    try {
      outcome = await this.repo.saveMarks(ctx, schoolId, caller.userId, writes);
    } catch (error) {
      if (isCheckViolation(error)) {
        throw validation({ rows: "The marks exceed the subject maximum." });
      }
      throw error;
    }
    if (outcome.conflictKeys.length > 0) {
      throw conflict(
        "Some marks were changed by someone else — reload those rows.",
      );
    }
    return { saved: outcome.saved.map(toMarkRow) };
  }

  // -------------------------------------------------------------------------
  // Result calculation (P11-04)
  // -------------------------------------------------------------------------

  /**
   * Deterministic preview calculation (P11-04): every roster student with at
   * least one mark row gets an `exam_results` row whose grade comes from the
   * exam's grading scale, whose `scale_snapshot` freezes the bands used and
   * whose `rank` is the standard competition rank by percentage. Idempotent:
   * running the preview again overwrites the same rows with the same values.
   */
  private async calculatePreview(
    ctx: TenantCtx,
    schoolId: string,
    exam: ExamRow,
  ): Promise<{
    resultCount: number;
    missingMarks: number;
    studentsWithoutMarks: number;
  }> {
    const [scale, roster, marks] = await Promise.all([
      this.repo.findScale(ctx, exam.gradingScaleId),
      this.repo.listRoster(ctx, {
        academicYearId: exam.academicYearId,
        classId: exam.classId,
      }),
      this.repo.listMarksForExam(ctx, exam.id),
    ]);
    if (scale === null) {
      throw validation({
        gradingScaleId: "The exam's grading scale is missing.",
      });
    }
    const bands: CalcBand[] = scale.bands.map((band) => ({
      minPercent: normalizeDecimal(band.minPercent.toString()),
      maxPercent: normalizeDecimal(band.maxPercent.toString()),
      gradeLabel: band.gradeLabel,
      gradePoint: normalizeDecimal(band.gradePoint.toString()),
      isPass: band.isPass,
    }));
    const subjects = exam.subjects.map((subject) => ({
      id: subject.id,
      maxMarks: normalizeDecimal(subject.maxMarks.toString()),
      passMarks: normalizeDecimal(subject.passMarks.toString()),
    }));
    const marksByStudent = new Map<string, MarkRowRecord[]>();
    for (const mark of marks) {
      const list = marksByStudent.get(mark.studentId) ?? [];
      list.push(mark);
      marksByStudent.set(mark.studentId, list);
    }

    const calculated: Array<{
      studentId: string;
      enrollmentId: string;
      result: ReturnType<typeof calculateResult>;
    }> = [];
    let missingMarks = 0;
    let studentsWithoutMarks = 0;
    for (const student of roster) {
      const studentMarks = marksByStudent.get(student.studentId) ?? [];
      if (studentMarks.length === 0) {
        studentsWithoutMarks += 1;
        continue;
      }
      missingMarks += exam.subjects.filter(
        (subject) =>
          !studentMarks.some((mark) => mark.examSubjectId === subject.id),
      ).length;
      const result = calculateResult({
        subjects,
        marks: studentMarks.map((mark) => ({
          examSubjectId: mark.examSubjectId,
          status: mark.status,
          marksObtained:
            mark.marksObtained === null
              ? null
              : normalizeDecimal(mark.marksObtained.toString()),
        })),
        bands,
      });
      calculated.push({
        studentId: student.studentId,
        enrollmentId: student.enrollmentId,
        result,
      });
    }

    const ranks = assignRanks(
      calculated.map((entry) => entry.result.percentage),
    );
    const calculatedAt = new Date();
    const snapshot = bands.map((band) => ({ ...band }));
    const rows: ResultUpsertRow[] = calculated.map((entry, index) => ({
      schoolId,
      studentId: entry.studentId,
      enrollmentId: entry.enrollmentId,
      totalMarks: entry.result.totalMarks,
      percentage: entry.result.percentage,
      gradeLabel: entry.result.gradeLabel,
      gradePoint: entry.result.gradePoint,
      isPass: entry.result.isPass,
      rank: ranks[index] ?? 0,
      scaleSnapshot: snapshot,
      calculatedAt,
    }));
    await this.repo.upsertResults(ctx, exam.id, rows, false);
    return {
      resultCount: rows.length,
      missingMarks,
      studentsWithoutMarks,
    };
  }

  // -------------------------------------------------------------------------
  // Published-result corrections (P11-05)
  // -------------------------------------------------------------------------

  /**
   * Corrects one mark of a PUBLISHED result (US-052, Business Spec §7.3):
   * reason is mandatory, the old → new values are appended to
   * `result_corrections`, the mark write runs through the
   * `app.allow_published_correction` escape hatch and the student's result
   * (plus every rank of the exam) is recalculated with the bands frozen in
   * the result's `scale_snapshot`. Audited as `result.corrected`.
   */
  async correctResult(
    ctx: TenantCtx,
    schoolId: string,
    caller: ExamsCaller,
    examId: string,
    studentId: string,
    input: CorrectResultInput,
  ): Promise<CorrectResultResponse> {
    const exam = await this.repo.findExam(ctx, examId);
    if (exam === null) throw new AppError("NOT_FOUND");
    if (exam.status !== "published") {
      throw conflict("Only published results can be corrected.");
    }
    const result = await this.repo.findResult(ctx, examId, studentId);
    if (result === null) throw new AppError("NOT_FOUND");
    const subject = exam.subjects.find(
      (item) => item.id === input.examSubjectId,
    );
    if (subject === undefined) {
      throw validation({
        examSubjectId: "Choose a subject of this exam.",
      });
    }
    const newMarks =
      input.status === "present" ? (input.marksObtained ?? null) : null;
    if (input.status === "present") {
      if (newMarks === null) {
        throw validation({ marksObtained: "Enter the marks." });
      }
      if (compareDecimal(newMarks, subject.maxMarks.toString()) > 0) {
        throw validation({
          marksObtained: `Marks cannot exceed the maximum (${normalizeDecimal(subject.maxMarks.toString())}).`,
        });
      }
    }
    const marksBefore = await this.repo.listMarksForExam(ctx, examId);
    const target = marksBefore.find(
      (mark) =>
        mark.examSubjectId === input.examSubjectId &&
        mark.studentId === studentId,
    );
    if (target === undefined) {
      throw validation({
        examSubjectId: "There is no mark for this subject to correct.",
      });
    }

    const outcome = await this.repo
      .applyCorrection(ctx, {
        schoolId,
        examId,
        studentId,
        examSubjectId: input.examSubjectId,
        newStatus: input.status,
        newMarks,
        reason: input.reason,
        correctedById: caller.userId,
        version: input.version,
      })
      .catch((error: unknown) => {
        if (isCheckViolation(error)) {
          throw validation({
            marksObtained: "The marks exceed the subject maximum.",
          });
        }
        throw error;
      });
    if (outcome === null) throw new AppError("NOT_FOUND");
    if (outcome === "conflict") {
      throw conflict("This mark was changed by someone else — reload it.");
    }

    // Recalculate the student's result from the current marks with the
    // bands frozen in the published result's snapshot.
    const bands = parseScaleSnapshot(result.scaleSnapshot);
    const subjects = exam.subjects.map((item) => ({
      id: item.id,
      maxMarks: normalizeDecimal(item.maxMarks.toString()),
      passMarks: normalizeDecimal(item.passMarks.toString()),
    }));
    const updatedMarks = marksBefore
      .filter((mark) => mark.studentId === studentId)
      .map((mark) =>
        mark.examSubjectId === input.examSubjectId
          ? { ...mark, status: input.status, marksObtained: newMarks }
          : mark,
      );
    const recalculated = calculateResult({
      subjects,
      marks: updatedMarks.map((mark) => ({
        examSubjectId: mark.examSubjectId,
        status: mark.status,
        marksObtained:
          mark.marksObtained === null
            ? null
            : normalizeDecimal(mark.marksObtained.toString()),
      })),
      bands,
    });
    const recalculatedAt = new Date();
    await this.repo.updateResult(ctx, result.id, {
      totalMarks: recalculated.totalMarks,
      percentage: recalculated.percentage,
      gradeLabel: recalculated.gradeLabel,
      gradePoint: recalculated.gradePoint,
      isPass: recalculated.isPass,
      rank: result.rank,
      calculatedAt: recalculatedAt,
    });

    // Re-rank every result of the exam (standard competition ranking).
    const all = await this.repo.listExamResults(ctx, examId);
    const ranks = assignRanks(
      all.map((row) => normalizeDecimal(row.percentage.toString())),
    );
    for (let index = 0; index < all.length; index += 1) {
      const row = all[index];
      if (row === undefined) continue;
      const rank = ranks[index] ?? null;
      if (row.rank === rank) continue;
      await this.repo.updateResult(ctx, row.id, {
        totalMarks: normalizeDecimal(row.totalMarks.toString()),
        percentage: normalizeDecimal(row.percentage.toString()),
        gradeLabel: row.gradeLabel,
        gradePoint: normalizeDecimal(row.gradePoint.toString()),
        isPass: row.isPass,
        rank,
        calculatedAt: row.calculatedAt,
      });
    }

    await this.audit.record({
      action: "result.corrected",
      targetType: "exam_result",
      targetId: result.id,
      summary: {
        examId,
        studentId,
        examSubjectId: input.examSubjectId,
        oldStatus: outcome.oldStatus,
        newStatus: input.status,
        oldMarks:
          outcome.oldMarks === null ? null : normalizeDecimal(outcome.oldMarks),
        newMarks: newMarks === null ? null : normalizeDecimal(newMarks),
      },
    });

    const fresh = await this.repo.findResult(ctx, examId, studentId);
    if (fresh === null) throw new AppError("NOT_FOUND");
    return {
      correction: toCorrection(outcome.correction),
      result: toResultRow(fresh),
    };
  }

  // -------------------------------------------------------------------------
  // Results list (P11-06)
  // -------------------------------------------------------------------------

  /**
   * Paginated results list (`GET /results`, Business Spec §7.2 "Exams &
   * Results"): search by student name/code, filters year/class/section/
   * subject/exam/published, sortable. A teacher only sees the exams of the
   * classes they are assigned to (US-022); the School Admin sees all.
   */
  async listResults(
    ctx: TenantCtx,
    schoolId: string,
    caller: ExamsCaller,
    query: ResultListQuery,
  ): Promise<ResultList> {
    let scope: Array<{ academicYearId: string; classId: string }> | null = null;
    if (caller.role === "teacher") {
      const scopes = await this.repo.listTeacherScopes(ctx, caller.userId);
      const seen = new Set<string>();
      scope = [];
      for (const item of scopes) {
        const key = `${item.academicYearId}:${item.classId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        scope.push({
          academicYearId: item.academicYearId,
          classId: item.classId,
        });
      }
    }
    const { rows, total } = await this.repo.listResultsPage(ctx, schoolId, {
      page: query.page,
      pageSize: query.pageSize,
      sortOrder: query.sortOrder,
      ...(query.search === undefined ? {} : { search: query.search }),
      ...(query.sortBy === undefined ? {} : { sortBy: query.sortBy }),
      ...(query.examId === undefined ? {} : { examId: query.examId }),
      ...(query.academicYearId === undefined
        ? {}
        : { academicYearId: query.academicYearId }),
      ...(query.classId === undefined ? {} : { classId: query.classId }),
      ...(query.sectionId === undefined ? {} : { sectionId: query.sectionId }),
      ...(query.subjectId === undefined ? {} : { subjectId: query.subjectId }),
      ...(query.published === undefined ? {} : { published: query.published }),
      scope,
    });
    return buildPageResult(rows.map(toResultRow), total, query);
  }

  /** Correction history of one exam (P11-05), newest first. */
  async listCorrections(
    ctx: TenantCtx,
    examId: string,
  ): Promise<ResultCorrectionList> {
    const exam = await this.repo.findExam(ctx, examId);
    if (exam === null) throw new AppError("NOT_FOUND");
    const rows = await this.repo.listCorrections(ctx, examId);
    return { items: rows.map(toCorrection) };
  }
}
