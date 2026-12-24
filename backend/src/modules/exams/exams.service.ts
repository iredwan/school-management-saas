import { Inject, Injectable } from "@nestjs/common";
import type {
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
import {
  ExamsRepository,
  type ExamRow,
  type ScaleRow,
} from "./exams.repository.js";

export interface ExamsCaller {
  readonly userId: string;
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
    await this.repo.setExamStatus(ctx, id, {
      status: to,
      ...(to === "published"
        ? { publishedById: caller.userId, publishedAt: new Date() }
        : {}),
    });
    await this.audit.record({
      action: to === "published" ? "exam.published" : "exam.status_changed",
      targetType: "exam",
      targetId: id,
      summary: { from, to },
    });
    return this.getExam(ctx, id);
  }
}
