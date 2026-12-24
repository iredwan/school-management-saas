import { Inject, Injectable } from "@nestjs/common";
import type { AdmissionListQuery } from "@sms/contracts";
import {
  escapeLike,
  paginationArgs,
} from "../../common/pagination/pagination.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import { nextNumber } from "../../database/tenant-raw.js";
import type { Prisma } from "../../generated/prisma/client.js";

export const APPLICATION_INCLUDE = {
  targetAcademicYear: { select: { name: true } },
  targetClass: { select: { name: true } },
  targetSection: { select: { name: true } },
} as const;

export type ApplicationRow = Prisma.AdmissionApplicationGetPayload<{
  include: typeof APPLICATION_INCLUDE;
}>;

type SortOrder = "asc" | "desc";

function applicationOrderBy(
  sortBy: string | undefined,
  sortOrder: SortOrder,
): Prisma.AdmissionApplicationOrderByWithRelationInput[] {
  const field =
    sortBy === "applicationNo" ||
    sortBy === "applicantName" ||
    sortBy === "status" ||
    sortBy === "submittedAt"
      ? sortBy
      : "createdAt";
  return [{ [field]: sortOrder }, { id: sortOrder }];
}

export interface ApprovalOutcome {
  readonly outcome: "ok" | "not_found" | "illegal_transition";
  readonly studentId?: string;
}

/**
 * Repository for admission applications (P8-06, 05_Schema §3.5, US-023).
 * The approval runs in ONE tenant transaction: the student, its guardian and
 * the first enrollment are created together with the status change — either
 * all of it happens or none of it does.
 */
@Injectable()
export class AdmissionsRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  async listApplications(
    ctx: TenantCtx,
    schoolId: string,
    query: AdmissionListQuery,
  ): Promise<{ rows: ApplicationRow[]; total: number }> {
    const escaped =
      query.search === undefined ? undefined : escapeLike(query.search);
    const where: Prisma.AdmissionApplicationWhereInput = {
      schoolId,
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.targetAcademicYearId === undefined
        ? {}
        : { targetAcademicYearId: query.targetAcademicYearId }),
      ...(query.targetClassId === undefined
        ? {}
        : { targetClassId: query.targetClassId }),
      ...(escaped === undefined
        ? {}
        : {
            OR: [
              { applicantName: { contains: escaped, mode: "insensitive" } },
              { applicationNo: { contains: escaped, mode: "insensitive" } },
              { guardianPhone: { contains: escaped, mode: "insensitive" } },
              { guardianName: { contains: escaped, mode: "insensitive" } },
            ],
          }),
    };
    const args = paginationArgs(query);
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.admissionApplication.count({ where }),
        tx.admissionApplication.findMany({
          where,
          include: APPLICATION_INCLUDE,
          orderBy: applicationOrderBy(query.sortBy, query.sortOrder),
          skip: args.skip,
          take: args.take,
        }),
      ]);
      return { rows, total };
    });
  }

  findApplication(ctx: TenantCtx, id: string): Promise<ApplicationRow | null> {
    return this.db.forTenant(ctx).admissionApplication.findUnique({
      where: { id },
      include: APPLICATION_INCLUDE,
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

  /** Creates the application with a generated number in one transaction. */
  async createApplication(
    ctx: TenantCtx,
    schoolId: string,
    data: {
      readonly applicantName: string;
      readonly dateOfBirth?: Date;
      readonly gender?: "male" | "female" | "other" | "unspecified";
      readonly guardianName: string;
      readonly guardianPhone: string;
      readonly guardianEmail?: string;
      readonly previousSchool?: string;
      readonly targetAcademicYearId: string;
      readonly targetClassId: string;
      readonly targetSectionId?: string;
      readonly createdById: string;
      readonly formatCode: (sequence: number) => string;
      readonly codeScope: string;
    },
  ): Promise<ApplicationRow> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const sequence = await nextNumber(
        tx,
        schoolId,
        "admission",
        data.codeScope,
      );
      const created = await tx.admissionApplication.create({
        data: {
          schoolId,
          applicationNo: data.formatCode(sequence),
          applicantName: data.applicantName,
          ...(data.dateOfBirth === undefined
            ? {}
            : { dateOfBirth: data.dateOfBirth }),
          ...(data.gender === undefined ? {} : { gender: data.gender }),
          guardianName: data.guardianName,
          guardianPhone: data.guardianPhone,
          ...(data.guardianEmail === undefined
            ? {}
            : { guardianEmail: data.guardianEmail }),
          ...(data.previousSchool === undefined
            ? {}
            : { previousSchool: data.previousSchool }),
          targetAcademicYearId: data.targetAcademicYearId,
          targetClassId: data.targetClassId,
          ...(data.targetSectionId === undefined
            ? {}
            : { targetSectionId: data.targetSectionId }),
          createdById: data.createdById,
        },
      });
      const row = await tx.admissionApplication.findUnique({
        where: { id: created.id },
        include: APPLICATION_INCLUDE,
      });
      if (row === null)
        throw new Error("application not readable after create");
      return row;
    });
  }

  async updateApplication(
    ctx: TenantCtx,
    id: string,
    version: number,
    data: Prisma.AdmissionApplicationUpdateInput,
  ): Promise<"ok" | "not_found" | "conflict" | "not_draft"> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const existing = await tx.admissionApplication.findUnique({
        where: { id },
      });
      if (existing === null) return "not_found";
      if (existing.status !== "draft") return "not_draft";
      if (existing.version !== version) return "conflict";
      await tx.admissionApplication.update({
        where: { id },
        data: { ...data, version: { increment: 1 } },
      });
      return "ok";
    });
  }

  /**
   * Plain state change (draft→submitted, submitted→under_review, and
   * under_review→rejected). Approval uses `approveApplication` below because
   * it must also create the student.
   */
  async transition(
    ctx: TenantCtx,
    id: string,
    to: "submitted" | "under_review" | "rejected",
    data: {
      readonly reviewedById?: string;
      readonly decisionNote?: string;
      readonly now: Date;
    },
  ): Promise<"ok" | "not_found" | "illegal_transition"> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const existing = await tx.admissionApplication.findUnique({
        where: { id },
      });
      if (existing === null) return "not_found";
      const allowed: Record<string, readonly string[]> = {
        draft: ["submitted"],
        submitted: ["under_review"],
        under_review: ["approved", "rejected"],
      };
      if (!(allowed[existing.status] ?? []).includes(to)) {
        return "illegal_transition";
      }
      await tx.admissionApplication.update({
        where: { id },
        data: {
          status: to,
          ...(to === "submitted" ? { submittedAt: data.now } : {}),
          ...(to === "under_review" || to === "rejected"
            ? {
                reviewedById: data.reviewedById ?? null,
                reviewedAt: data.now,
              }
            : {}),
          ...(data.decisionNote === undefined
            ? {}
            : { decisionNote: data.decisionNote }),
        },
      });
      return "ok";
    });
  }

  /**
   * Approves an application and creates the student + guardian link + first
   * enrollment in the SAME transaction (US-023: "approval creates the student
   * + first enrollment atomically"). Any failure rolls everything back.
   */
  async approveApplication(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
    data: {
      readonly reviewedById: string;
      readonly decisionNote?: string;
      readonly now: Date;
      readonly academicYearId: string;
      readonly classId: string;
      readonly sectionId: string | null;
      readonly rollNo: number | null;
      readonly formatCode: (sequence: number) => string;
      readonly codeScope: string;
    },
  ): Promise<ApprovalOutcome> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const existing = await tx.admissionApplication.findUnique({
        where: { id },
      });
      if (existing === null) return { outcome: "not_found" };
      if (existing.status !== "under_review") {
        return { outcome: "illegal_transition" };
      }

      const studentCode = data.formatCode(
        await nextNumber(tx, schoolId, "student_code", data.codeScope),
      );
      const student = await tx.student.create({
        data: {
          schoolId,
          studentCode,
          fullName: existing.applicantName,
          ...(existing.dateOfBirth === null
            ? {}
            : { dateOfBirth: existing.dateOfBirth }),
          gender: existing.gender,
          admittedOn: data.now,
          status: "active",
        },
      });

      const guardian = await tx.guardian.create({
        data: {
          schoolId,
          fullName: existing.guardianName,
          phone: existing.guardianPhone,
          ...(existing.guardianEmail === null
            ? {}
            : { email: existing.guardianEmail }),
        },
      });
      await tx.studentGuardian.create({
        data: {
          schoolId,
          studentId: student.id,
          guardianId: guardian.id,
          relation: "guardian",
          isPrimary: true,
        },
      });

      await tx.studentEnrollment.create({
        data: {
          schoolId,
          studentId: student.id,
          academicYearId: data.academicYearId,
          classId: data.classId,
          ...(data.sectionId === null ? {} : { sectionId: data.sectionId }),
          ...(data.rollNo === null ? {} : { rollNo: data.rollNo }),
          status: "active",
          startedOn: data.now,
        },
      });

      await tx.admissionApplication.update({
        where: { id },
        data: {
          status: "approved",
          reviewedById: data.reviewedById,
          reviewedAt: data.now,
          ...(data.decisionNote === undefined
            ? {}
            : { decisionNote: data.decisionNote }),
          studentId: student.id,
          version: { increment: 1 },
        },
      });
      return { outcome: "ok", studentId: student.id };
    });
  }
}
