import { Inject, Injectable } from "@nestjs/common";
import type { ExamListQuery } from "@sms/contracts";
import {
  escapeLike,
  paginationArgs,
} from "../../common/pagination/pagination.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import { allowPublishedCorrection } from "../../database/tenant-raw.js";
import type { Prisma } from "../../generated/prisma/client.js";

/** Grading scale with its bands (ordered low → high). */
export const SCALE_INCLUDE = {
  bands: { orderBy: { minPercent: "asc" } },
} as const;
export type ScaleRow = Prisma.GradingScaleGetPayload<{
  include: typeof SCALE_INCLUDE;
}>;

export const EXAM_INCLUDE = {
  academicYear: { select: { name: true } },
  class: { select: { name: true } },
  gradingScale: { select: { name: true } },
  publishedBy: { select: { name: true } },
  subjects: {
    include: { subject: { select: { name: true, code: true } } },
    orderBy: { createdAt: "asc" },
  },
} as const;
export type ExamRow = Prisma.ExamGetPayload<{ include: typeof EXAM_INCLUDE }>;

export interface ScaleBandInput {
  readonly minPercent: string;
  readonly maxPercent: string;
  readonly gradeLabel: string;
  readonly gradePoint: string;
  readonly isPass: boolean;
}

export interface SubjectInput {
  readonly subjectId: string;
  readonly maxMarks: string;
  readonly passMarks: string;
  readonly examDate?: string;
}

interface ScaleWrite {
  readonly name?: string;
  readonly isDefault?: boolean;
}

/**
 * Exams & results repository (P11-02..P11-06, 05_Schema §3.8). Tenant-scoped
 * Prisma client only — RLS is the authoritative boundary.
 */
@Injectable()
export class ExamsRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  // -------------------------------------------------------------------------
  // Lookups
  // -------------------------------------------------------------------------

  findAcademicYear(
    ctx: TenantCtx,
    id: string,
  ): Promise<{ id: string; name: string } | null> {
    return this.db.forTenant(ctx).academicYear.findUnique({
      where: { id },
      select: { id: true, name: true },
    });
  }

  findClass(
    ctx: TenantCtx,
    id: string,
  ): Promise<{ id: string; name: string } | null> {
    return this.db
      .forTenant(ctx)
      .class.findUnique({ where: { id }, select: { id: true, name: true } });
  }

  findSubject(
    ctx: TenantCtx,
    id: string,
  ): Promise<{ id: string; name: string } | null> {
    return this.db
      .forTenant(ctx)
      .subject.findUnique({ where: { id }, select: { id: true, name: true } });
  }

  findSchoolSetting(
    ctx: TenantCtx,
    schoolId: string,
  ): Promise<{ defaultGradingScaleId: string | null } | null> {
    return this.db.forTenant(ctx).schoolSetting.findUnique({
      where: { schoolId },
      select: { defaultGradingScaleId: true },
    });
  }

  // -------------------------------------------------------------------------
  // Grading scales (P11-02)
  // -------------------------------------------------------------------------

  listScales(ctx: TenantCtx): Promise<ScaleRow[]> {
    return this.db.forTenant(ctx).gradingScale.findMany({
      include: SCALE_INCLUDE,
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    });
  }

  findScale(ctx: TenantCtx, id: string): Promise<ScaleRow | null> {
    return this.db
      .forTenant(ctx)
      .gradingScale.findUnique({ where: { id }, include: SCALE_INCLUDE });
  }

  async createScale(
    ctx: TenantCtx,
    schoolId: string,
    data: {
      name: string;
      isDefault: boolean;
      bands: readonly ScaleBandInput[];
    },
  ): Promise<string> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      if (data.isDefault) {
        await tx.gradingScale.updateMany({
          where: { isDefault: true },
          data: { isDefault: false, version: { increment: 1 } },
        });
      }
      const scale = await tx.gradingScale.create({
        data: { schoolId, name: data.name, isDefault: data.isDefault },
        select: { id: true },
      });
      await tx.gradingScaleBand.createMany({
        data: data.bands.map((band) => ({
          schoolId,
          scaleId: scale.id,
          minPercent: band.minPercent,
          maxPercent: band.maxPercent,
          gradeLabel: band.gradeLabel,
          gradePoint: band.gradePoint,
          isPass: band.isPass,
        })),
      });
      if (data.isDefault) {
        await tx.schoolSetting.update({
          where: { schoolId },
          data: { defaultGradingScaleId: scale.id },
        });
      }
      return scale.id;
    });
  }

  /**
   * Optimistic update (`WHERE id = ? AND version = ?`). Returns false when the
   * row is missing or the version is stale — the service distinguishes 404
   * from 409 by re-reading the row.
   */
  async updateScale(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
    write: ScaleWrite,
    bands: readonly ScaleBandInput[] | undefined,
    version: number,
  ): Promise<boolean> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      if (write.isDefault === true) {
        await tx.gradingScale.updateMany({
          where: { isDefault: true, NOT: { id } },
          data: { isDefault: false, version: { increment: 1 } },
        });
      }
      const updated = await tx.gradingScale.updateMany({
        where: { id, version },
        data: {
          ...(write.name === undefined ? {} : { name: write.name }),
          ...(write.isDefault === undefined
            ? {}
            : { isDefault: write.isDefault }),
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) return false;
      if (bands !== undefined) {
        await tx.gradingScaleBand.deleteMany({ where: { scaleId: id } });
        await tx.gradingScaleBand.createMany({
          data: bands.map((band) => ({
            schoolId,
            scaleId: id,
            minPercent: band.minPercent,
            maxPercent: band.maxPercent,
            gradeLabel: band.gradeLabel,
            gradePoint: band.gradePoint,
            isPass: band.isPass,
          })),
        });
      }
      if (write.isDefault === true) {
        await tx.schoolSetting.update({
          where: { schoolId },
          data: { defaultGradingScaleId: id },
        });
      } else if (write.isDefault === false) {
        const setting = await tx.schoolSetting.findUnique({
          where: { schoolId },
          select: { defaultGradingScaleId: true },
        });
        if (setting?.defaultGradingScaleId === id) {
          await tx.schoolSetting.update({
            where: { schoolId },
            data: { defaultGradingScaleId: null },
          });
        }
      }
      return true;
    });
  }

  // -------------------------------------------------------------------------
  // Exams (P11-02)
  // -------------------------------------------------------------------------

  async listExams(
    ctx: TenantCtx,
    schoolId: string,
    query: ExamListQuery,
  ): Promise<{ rows: ExamRow[]; total: number }> {
    const and: Prisma.ExamWhereInput[] = [{ schoolId }];
    if (query.academicYearId !== undefined) {
      and.push({ academicYearId: query.academicYearId });
    }
    if (query.classId !== undefined) and.push({ classId: query.classId });
    if (query.status !== undefined) and.push({ status: query.status });
    if (query.search !== undefined) {
      and.push({
        name: { contains: escapeLike(query.search), mode: "insensitive" },
      });
    }
    const where: Prisma.ExamWhereInput = { AND: and };
    const args = paginationArgs(query);
    const orderField = query.sortBy ?? "startsOn";
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.exam.count({ where }),
        tx.exam.findMany({
          where,
          include: EXAM_INCLUDE,
          orderBy: [{ [orderField]: query.sortOrder }, { id: query.sortOrder }],
          skip: args.skip,
          take: args.take,
        }),
      ]);
      return { rows, total };
    });
  }

  findExam(ctx: TenantCtx, id: string): Promise<ExamRow | null> {
    return this.db
      .forTenant(ctx)
      .exam.findUnique({ where: { id }, include: EXAM_INCLUDE });
  }

  findExamByUnique(
    ctx: TenantCtx,
    where: {
      schoolId: string;
      academicYearId: string;
      classId: string;
      name: string;
    },
  ): Promise<{ id: string } | null> {
    return this.db.forTenant(ctx).exam.findUnique({
      where: {
        schoolId_academicYearId_classId_name: {
          schoolId: where.schoolId,
          academicYearId: where.academicYearId,
          classId: where.classId,
          name: where.name,
        },
      },
      select: { id: true },
    });
  }

  async createExam(
    ctx: TenantCtx,
    schoolId: string,
    data: {
      academicYearId: string;
      classId: string;
      name: string;
      gradingScaleId: string;
      startsOn: Date;
      endsOn: Date;
      subjects: readonly SubjectInput[];
    },
  ): Promise<string> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const exam = await tx.exam.create({
        data: {
          schoolId,
          academicYearId: data.academicYearId,
          classId: data.classId,
          name: data.name,
          gradingScaleId: data.gradingScaleId,
          startsOn: data.startsOn,
          endsOn: data.endsOn,
        },
        select: { id: true },
      });
      await this.insertSubjects(tx, schoolId, exam.id, data.subjects);
      return exam.id;
    });
  }

  private async insertSubjects(
    tx: Prisma.TransactionClient,
    schoolId: string,
    examId: string,
    subjects: readonly SubjectInput[],
  ): Promise<void> {
    if (subjects.length === 0) return;
    await tx.examSubject.createMany({
      data: subjects.map((subject) => ({
        schoolId,
        examId,
        subjectId: subject.subjectId,
        maxMarks: subject.maxMarks,
        passMarks: subject.passMarks,
        ...(subject.examDate === undefined
          ? {}
          : { examDate: new Date(`${subject.examDate}T00:00:00.000Z`) }),
      })),
    });
  }

  /** Optimistic update (`WHERE id = ? AND version = ?`); false = stale/missing. */
  async updateExam(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
    write: {
      name?: string;
      gradingScaleId?: string;
      startsOn?: Date;
      endsOn?: Date;
      subjects?: readonly SubjectInput[];
    },
    version: number,
  ): Promise<boolean> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const updated = await tx.exam.updateMany({
        where: { id, version },
        data: {
          ...(write.name === undefined ? {} : { name: write.name }),
          ...(write.gradingScaleId === undefined
            ? {}
            : { gradingScaleId: write.gradingScaleId }),
          ...(write.startsOn === undefined ? {} : { startsOn: write.startsOn }),
          ...(write.endsOn === undefined ? {} : { endsOn: write.endsOn }),
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) return false;
      if (write.subjects !== undefined) {
        await tx.examSubject.deleteMany({ where: { examId: id } });
        await this.insertSubjects(tx, schoolId, id, write.subjects);
      }
      return true;
    });
  }

  async setExamStatus(
    ctx: TenantCtx,
    id: string,
    data: {
      status: "marks_entry" | "preview" | "published";
      publishedById?: string;
      publishedAt?: Date;
    },
  ): Promise<void> {
    await this.db.tenantTransaction(ctx, async (tx) => {
      await tx.exam.update({
        where: { id },
        data: {
          status: data.status,
          ...(data.publishedById === undefined
            ? {}
            : { publishedById: data.publishedById }),
          ...(data.publishedAt === undefined
            ? {}
            : { publishedAt: data.publishedAt }),
          version: { increment: 1 },
        },
      });
    });
  }

  markCountForExam(ctx: TenantCtx, examId: string): Promise<number> {
    return this.db.forTenant(ctx).examMark.count({
      where: { examSubject: { examId } },
    });
  }

  // -------------------------------------------------------------------------
  // Marks entry (P11-03)
  // -------------------------------------------------------------------------

  /** Active assignment scopes of the teacher profile linked to one account. */
  async listTeacherScopes(
    ctx: TenantCtx,
    userId: string,
  ): Promise<
    Array<{
      academicYearId: string;
      classId: string;
      sectionId: string | null;
      subjectId: string | null;
    }>
  > {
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

  /** Active roster of the exam's class for its academic year. */
  async listRoster(
    ctx: TenantCtx,
    filter: { academicYearId: string; classId: string },
  ): Promise<RosterRow[]> {
    const rows = await this.db.forTenant(ctx).studentEnrollment.findMany({
      where: {
        academicYearId: filter.academicYearId,
        classId: filter.classId,
        status: "active",
        student: { deletedAt: null },
      },
      select: {
        id: true,
        studentId: true,
        rollNo: true,
        sectionId: true,
        section: { select: { name: true } },
        student: { select: { studentCode: true, fullName: true } },
      },
      orderBy: [
        { section: { name: "asc" } },
        { rollNo: "asc" },
        { student: { fullName: "asc" } },
      ],
    });
    return rows.map((row) => ({
      studentId: row.studentId,
      studentCode: row.student.studentCode,
      fullName: row.student.fullName,
      enrollmentId: row.id,
      rollNo: row.rollNo,
      sectionId: row.sectionId,
      sectionName: row.section?.name ?? null,
    }));
  }

  /** Every mark row of the exam (with the subject + student it belongs to). */
  listMarksForExam(ctx: TenantCtx, examId: string): Promise<MarkRow[]> {
    return this.db.forTenant(ctx).examMark.findMany({
      where: { examSubject: { examId } },
      include: {
        examSubject: { select: { subjectId: true } },
        enteredBy: { select: { name: true } },
      },
      orderBy: { createdAt: "asc" },
    });
  }

  /**
   * Bulk save with optimistic concurrency (P11-03). Each row either creates a
   * new mark (no version) or updates the row with the exact version it read.
   * A stale/unknown version is reported as a conflict — the whole batch is
   * still written for the rows that succeeded (the grid autosaves per row).
   */
  async saveMarks(
    ctx: TenantCtx,
    schoolId: string,
    userId: string,
    rows: readonly MarkWriteRow[],
  ): Promise<{ saved: MarkRow[]; conflictKeys: string[] }> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const saved: MarkRow[] = [];
      const conflictKeys: string[] = [];
      const include = {
        examSubject: { select: { subjectId: true } },
        enteredBy: { select: { name: true } },
      } as const;
      for (const row of rows) {
        const existing = await tx.examMark.findUnique({
          where: {
            examSubjectId_studentId: {
              examSubjectId: row.examSubjectId,
              studentId: row.studentId,
            },
          },
          select: { id: true, version: true },
        });
        const key = `${row.examSubjectId}:${row.studentId}`;
        if (existing === null) {
          if (row.version !== undefined) {
            conflictKeys.push(key);
            continue;
          }
          const created = await tx.examMark.create({
            data: {
              schoolId,
              examSubjectId: row.examSubjectId,
              studentId: row.studentId,
              enrollmentId: row.enrollmentId,
              status: row.status,
              marksObtained: row.marksObtained,
              enteredById: userId,
            },
            include,
          });
          saved.push(created);
          continue;
        }
        if (row.version === undefined || existing.version !== row.version) {
          conflictKeys.push(key);
          continue;
        }
        const updated = await tx.examMark.updateMany({
          where: { id: existing.id, version: row.version },
          data: {
            status: row.status,
            marksObtained: row.marksObtained,
            enrollmentId: row.enrollmentId,
            enteredById: userId,
            version: { increment: 1 },
          },
        });
        if (updated.count !== 1) {
          conflictKeys.push(key);
          continue;
        }
        const fresh = await tx.examMark.findUnique({
          where: { id: existing.id },
          include,
        });
        if (fresh !== null) saved.push(fresh);
      }
      return { saved, conflictKeys };
    });
  }

  // -------------------------------------------------------------------------
  // Results (P11-04..P11-06)
  // -------------------------------------------------------------------------

  /**
   * Upserts the calculated results of one exam. `publishedAt` stays unchanged
   * unless `publish` is true (the publish step stamps it).
   */
  async upsertResults(
    ctx: TenantCtx,
    examId: string,
    rows: readonly ResultUpsertRow[],
    publish: boolean,
  ): Promise<void> {
    await this.db.tenantTransaction(ctx, async (tx) => {
      for (const row of rows) {
        await tx.examResult.upsert({
          where: {
            examId_studentId: { examId, studentId: row.studentId },
          },
          create: {
            schoolId: row.schoolId,
            examId,
            studentId: row.studentId,
            enrollmentId: row.enrollmentId,
            totalMarks: row.totalMarks,
            percentage: row.percentage,
            gradeLabel: row.gradeLabel,
            gradePoint: row.gradePoint,
            isPass: row.isPass,
            rank: row.rank,
            scaleSnapshot: row.scaleSnapshot,
            calculatedAt: row.calculatedAt,
            publishedAt: publish ? row.calculatedAt : null,
          },
          update: {
            enrollmentId: row.enrollmentId,
            totalMarks: row.totalMarks,
            percentage: row.percentage,
            gradeLabel: row.gradeLabel,
            gradePoint: row.gradePoint,
            isPass: row.isPass,
            rank: row.rank,
            scaleSnapshot: row.scaleSnapshot,
            calculatedAt: row.calculatedAt,
            ...(publish ? { publishedAt: row.calculatedAt } : {}),
          },
        });
      }
    });
  }

  countResults(ctx: TenantCtx, examId: string): Promise<number> {
    return this.db.forTenant(ctx).examResult.count({ where: { examId } });
  }

  async publishResults(
    ctx: TenantCtx,
    examId: string,
    publishedAt: Date,
  ): Promise<void> {
    await this.db.tenantTransaction(ctx, async (tx) => {
      await tx.examResult.updateMany({
        where: { examId },
        data: { publishedAt },
      });
    });
  }

  async listExamResults(ctx: TenantCtx, examId: string): Promise<ResultRow[]> {
    return this.db.forTenant(ctx).examResult.findMany({
      where: { examId },
      include: RESULT_INCLUDE,
      orderBy: [{ percentage: "desc" }, { id: "asc" }],
    });
  }

  async updateResult(
    ctx: TenantCtx,
    id: string,
    data: {
      totalMarks: string;
      percentage: string;
      gradeLabel: string;
      gradePoint: string;
      isPass: boolean;
      rank: number | null;
      calculatedAt: Date;
    },
  ): Promise<void> {
    await this.db.tenantTransaction(ctx, async (tx) => {
      await tx.examResult.update({ where: { id }, data });
    });
  }

  async listResultsPage(
    ctx: TenantCtx,
    schoolId: string,
    query: {
      page: number;
      pageSize: number;
      search?: string;
      sortBy?: string;
      sortOrder: "asc" | "desc";
      examId?: string;
      academicYearId?: string;
      classId?: string;
      sectionId?: string;
      subjectId?: string;
      published?: boolean;
      scope?: readonly { academicYearId: string; classId: string }[] | null;
    },
  ): Promise<{ rows: ResultRow[]; total: number }> {
    if (
      query.scope !== null &&
      query.scope !== undefined &&
      query.scope.length === 0
    ) {
      return { rows: [], total: 0 };
    }
    const and: Prisma.ExamResultWhereInput[] = [{ schoolId }];
    if (query.examId !== undefined) and.push({ examId: query.examId });
    if (query.academicYearId !== undefined) {
      and.push({ exam: { academicYearId: query.academicYearId } });
    }
    if (query.classId !== undefined) {
      and.push({ exam: { classId: query.classId } });
    }
    if (query.sectionId !== undefined) {
      and.push({ enrollment: { sectionId: query.sectionId } });
    }
    if (query.subjectId !== undefined) {
      and.push({
        exam: { subjects: { some: { subjectId: query.subjectId } } },
      });
    }
    if (query.published !== undefined) {
      and.push(
        query.published
          ? { publishedAt: { not: null } }
          : { publishedAt: null },
      );
    }
    if (query.scope !== null && query.scope !== undefined) {
      and.push({
        OR: query.scope.map((scope) => ({
          exam: {
            academicYearId: scope.academicYearId,
            classId: scope.classId,
          },
        })),
      });
    }
    if (query.search !== undefined) {
      const escaped = escapeLike(query.search);
      and.push({
        OR: [
          { student: { fullName: { contains: escaped, mode: "insensitive" } } },
          {
            student: {
              studentCode: { contains: escaped, mode: "insensitive" },
            },
          },
        ],
      });
    }
    const where: Prisma.ExamResultWhereInput = { AND: and };
    const args = paginationArgs({ page: query.page, pageSize: query.pageSize });
    // Default order = rank order (percentage descending); an explicit sortBy
    // keeps the requested direction.
    const sortBy = query.sortBy ?? "percentage";
    const sortOrder = query.sortBy === undefined ? "desc" : query.sortOrder;
    const orderBy: Prisma.ExamResultOrderByWithRelationInput[] =
      sortBy === "studentName"
        ? [{ student: { fullName: sortOrder } }, { id: sortOrder }]
        : [{ [sortBy]: sortOrder }, { id: sortOrder }];
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.examResult.count({ where }),
        tx.examResult.findMany({
          where,
          include: RESULT_INCLUDE,
          orderBy,
          skip: args.skip,
          take: args.take,
        }),
      ]);
      return { rows, total };
    });
  }

  findResult(
    ctx: TenantCtx,
    examId: string,
    studentId: string,
  ): Promise<ResultRow | null> {
    return this.db.forTenant(ctx).examResult.findUnique({
      where: { examId_studentId: { examId, studentId } },
      include: RESULT_INCLUDE,
    });
  }

  async insertCorrection(
    ctx: TenantCtx,
    data: {
      schoolId: string;
      examId: string;
      studentId: string;
      examSubjectId: string;
      oldStatus: "present" | "absent" | "withheld";
      newStatus: "present" | "absent" | "withheld";
      oldMarks: string | null;
      newMarks: string | null;
      reason: string;
      correctedById: string;
    },
  ): Promise<CorrectionRow> {
    return this.db.forTenant(ctx).resultCorrection.create({
      data,
      include: CORRECTION_INCLUDE,
    });
  }

  /**
   * Correction write (P11-05): updates the locked mark row and appends the
   * `result_corrections` row inside ONE transaction that opts into the
   * published-marks escape hatch (`app.allow_published_correction`).
   * Returns `null` for a missing mark and `"conflict"` for a stale version.
   */
  async applyCorrection(
    ctx: TenantCtx,
    data: {
      schoolId: string;
      examId: string;
      studentId: string;
      examSubjectId: string;
      newStatus: "present" | "absent" | "withheld";
      newMarks: string | null;
      reason: string;
      correctedById: string;
      version?: number | undefined;
    },
  ): Promise<CorrectionOutcome | "conflict" | null> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const mark = await tx.examMark.findUnique({
        where: {
          examSubjectId_studentId: {
            examSubjectId: data.examSubjectId,
            studentId: data.studentId,
          },
        },
      });
      if (mark === null) return null;
      if (data.version !== undefined && mark.version !== data.version) {
        return "conflict";
      }
      await allowPublishedCorrection(tx);
      await tx.examMark.update({
        where: { id: mark.id },
        data: {
          status: data.newStatus,
          marksObtained: data.newMarks,
          enteredById: data.correctedById,
          version: { increment: 1 },
        },
      });
      const correction = await tx.resultCorrection.create({
        data: {
          schoolId: data.schoolId,
          examId: data.examId,
          studentId: data.studentId,
          examSubjectId: data.examSubjectId,
          oldStatus: mark.status,
          newStatus: data.newStatus,
          oldMarks: mark.marksObtained,
          newMarks: data.newMarks,
          reason: data.reason,
          correctedById: data.correctedById,
        },
        include: CORRECTION_INCLUDE,
      });
      return {
        correction,
        oldStatus: mark.status,
        oldMarks:
          mark.marksObtained === null ? null : mark.marksObtained.toString(),
      };
    });
  }

  listCorrections(ctx: TenantCtx, examId: string): Promise<CorrectionRow[]> {
    return this.db.forTenant(ctx).resultCorrection.findMany({
      where: { examId },
      include: CORRECTION_INCLUDE,
      orderBy: { createdAt: "desc" },
    });
  }
}

export const RESULT_INCLUDE = {
  exam: {
    select: {
      name: true,
      status: true,
      academicYearId: true,
      classId: true,
      academicYear: { select: { name: true } },
      class: { select: { name: true } },
    },
  },
  student: { select: { studentCode: true, fullName: true } },
  enrollment: {
    select: {
      sectionId: true,
      section: { select: { name: true } },
    },
  },
} as const;

export type ResultRow = Prisma.ExamResultGetPayload<{
  include: typeof RESULT_INCLUDE;
}>;

export const CORRECTION_INCLUDE = {
  examSubject: { select: { subject: { select: { name: true } } } },
  correctedBy: { select: { name: true } },
} as const;

export type CorrectionRow = Prisma.ResultCorrectionGetPayload<{
  include: typeof CORRECTION_INCLUDE;
}>;

export interface CorrectionOutcome {
  readonly correction: CorrectionRow;
  readonly oldStatus: "present" | "absent" | "withheld";
  readonly oldMarks: string | null;
}

export interface ResultWriteRow {
  readonly studentId: string;
  readonly enrollmentId: string;
  readonly totalMarks: string;
  readonly percentage: string;
  readonly gradeLabel: string;
  readonly gradePoint: string;
  readonly isPass: boolean;
  readonly rank: number;
  readonly scaleSnapshot: Prisma.InputJsonValue;
  readonly calculatedAt: Date;
}

/** Result row written by the calculation service (P11-04). */
export interface ResultUpsertRow extends ResultWriteRow {
  readonly schoolId: string;
}

/** Mark row written by the marks-entry endpoint (P11-03). */
export interface MarkWriteRow {
  readonly examSubjectId: string;
  readonly studentId: string;
  readonly enrollmentId: string;
  readonly status: "present" | "absent" | "withheld";
  readonly marksObtained: string | null;
  readonly version?: number | undefined;
}

export type MarkRow = Prisma.ExamMarkGetPayload<{
  include: {
    examSubject: { select: { subjectId: true } };
    enteredBy: { select: { name: true } };
  };
}>;

export interface RosterRow {
  readonly studentId: string;
  readonly studentCode: string;
  readonly fullName: string;
  readonly enrollmentId: string;
  readonly rollNo: number | null;
  readonly sectionId: string | null;
  readonly sectionName: string | null;
}
