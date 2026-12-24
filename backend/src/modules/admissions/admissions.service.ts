import { Inject, Injectable } from "@nestjs/common";
import {
  ADMISSION_TRANSITIONS,
  type AdmissionApplication,
  type AdmissionList,
  type AdmissionListQuery,
  type AdmissionTransitionInput,
  type CreateAdmissionInput,
  type UpdateAdmissionInput,
} from "@sms/contracts";
import {
  isCheckViolation,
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
  formatStudentCode,
  schoolYear,
  studentCodeScope,
} from "../students/student-code.js";
import {
  AdmissionsRepository,
  type ApplicationRow,
} from "./admissions.repository.js";

const APPLICATION_NUMBER_FORMAT = "YYYY-NNNN";

export function toApplication(row: ApplicationRow): AdmissionApplication {
  return {
    id: row.id,
    applicationNo: row.applicationNo,
    applicantName: row.applicantName,
    dateOfBirth: row.dateOfBirth === null ? null : dateOnly(row.dateOfBirth),
    gender: row.gender,
    guardianName: row.guardianName,
    guardianPhone: row.guardianPhone,
    guardianEmail: row.guardianEmail,
    previousSchool: row.previousSchool,
    targetAcademicYearId: row.targetAcademicYearId,
    targetAcademicYearName: row.targetAcademicYear.name,
    targetClassId: row.targetClassId,
    targetClassName: row.targetClass.name,
    targetSectionId: row.targetSectionId,
    targetSectionName: row.targetSection?.name ?? null,
    status: row.status,
    submittedAt: row.submittedAt?.toISOString() ?? null,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    decisionNote: row.decisionNote,
    studentId: row.studentId,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

function translate(error: unknown): AppError | null {
  const index = uniqueIndex(error);
  if (index !== null) {
    if (index.includes("admission_applications_student")) {
      return conflict("This application is already linked to a student.");
    }
    if (index.includes("application_no")) {
      return conflict("An application with this number already exists.");
    }
    if (index.includes("student_enrollments_section_roll")) {
      return validation({
        rollNo: "This roll number is already taken in that section.",
      });
    }
    if (index.includes("student_enrollments_active_year")) {
      return conflict(
        "The student already has an active enrollment for that academic year.",
      );
    }
    return conflict("A record with these values already exists.");
  }
  if (isForeignKeyViolation(error)) {
    return validation({
      placement: "The selected year, class or section is not valid.",
    });
  }
  if (isCheckViolation(error)) {
    return validation({ decisionNote: "Check the submitted values." });
  }
  return null;
}

/**
 * Admissions service (P8-06, US-023, AppFlow §5.4).
 *
 * Status machine: `draft → submitted → under_review → approved | rejected`;
 * any other transition answers 409. Approval creates the student, its primary
 * guardian link and the first enrollment in ONE transaction with the status
 * change; nothing is written when any step fails.
 */
@Injectable()
export class AdmissionsService {
  constructor(
    @Inject(AdmissionsRepository) private readonly repo: AdmissionsRepository,
  ) {}

  async listApplications(
    ctx: TenantCtx,
    schoolId: string,
    query: AdmissionListQuery,
  ): Promise<AdmissionList> {
    const { rows, total } = await this.repo.listApplications(
      ctx,
      schoolId,
      query,
    );
    return buildPageResult(rows.map(toApplication), total, query);
  }

  async getApplication(
    ctx: TenantCtx,
    id: string,
  ): Promise<AdmissionApplication> {
    const row = await this.repo.findApplication(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");
    return toApplication(row);
  }

  private async validateTarget(
    ctx: TenantCtx,
    target: {
      readonly academicYearId: string;
      readonly classId: string;
      readonly sectionId?: string | null;
    },
  ): Promise<void> {
    const [year, klass, section] = await Promise.all([
      this.repo.findAcademicYear(ctx, target.academicYearId),
      this.repo.findClass(ctx, target.classId),
      target.sectionId === undefined || target.sectionId === null
        ? Promise.resolve(null)
        : this.repo.findSection(ctx, target.sectionId),
    ]);
    const fieldErrors: Record<string, string> = {};
    if (year === null)
      fieldErrors.targetAcademicYearId = "Choose a valid academic year.";
    if (klass === null) fieldErrors.targetClassId = "Choose a valid class.";
    if (target.sectionId !== undefined && target.sectionId !== null) {
      if (section === null) {
        fieldErrors.targetSectionId = "Choose a valid section.";
      } else if (section.classId !== target.classId) {
        fieldErrors.targetSectionId = "The section belongs to another class.";
      }
    }
    if (Object.keys(fieldErrors).length > 0) throw validation(fieldErrors);
  }

  async createApplication(
    ctx: TenantCtx,
    schoolId: string,
    userId: string,
    input: CreateAdmissionInput,
  ): Promise<AdmissionApplication> {
    await this.validateTarget(ctx, {
      academicYearId: input.targetAcademicYearId,
      classId: input.targetClassId,
      ...(input.targetSectionId === undefined
        ? {}
        : { sectionId: input.targetSectionId }),
    });
    const year = schoolYear(new Date(), "Asia/Dhaka");
    try {
      const row = await this.repo.createApplication(ctx, schoolId, {
        applicantName: input.applicantName,
        ...(input.dateOfBirth === undefined
          ? {}
          : { dateOfBirth: new Date(`${input.dateOfBirth}T00:00:00.000Z`) }),
        ...(input.gender === undefined ? {} : { gender: input.gender }),
        guardianName: input.guardianName,
        guardianPhone: input.guardianPhone,
        ...(input.guardianEmail === undefined
          ? {}
          : { guardianEmail: input.guardianEmail }),
        ...(input.previousSchool === undefined
          ? {}
          : { previousSchool: input.previousSchool }),
        targetAcademicYearId: input.targetAcademicYearId,
        targetClassId: input.targetClassId,
        ...(input.targetSectionId === undefined
          ? {}
          : { targetSectionId: input.targetSectionId }),
        createdById: userId,
        formatCode: (sequence) =>
          formatStudentCode(APPLICATION_NUMBER_FORMAT, sequence, year),
        codeScope: `admission:${year}`,
      });
      return toApplication(row);
    } catch (error) {
      throw translate(error) ?? error;
    }
  }

  async updateApplication(
    ctx: TenantCtx,
    id: string,
    input: UpdateAdmissionInput,
  ): Promise<AdmissionApplication> {
    const existing = await this.repo.findApplication(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    if (existing.status !== "draft") {
      throw conflict("Only a draft application can be edited.");
    }
    const academicYearId =
      input.targetAcademicYearId ?? existing.targetAcademicYearId;
    const classId = input.targetClassId ?? existing.targetClassId;
    const sectionId =
      input.targetSectionId === undefined
        ? existing.targetSectionId
        : input.targetSectionId;
    if (
      input.targetAcademicYearId !== undefined ||
      input.targetClassId !== undefined ||
      input.targetSectionId !== undefined
    ) {
      await this.validateTarget(ctx, { academicYearId, classId, sectionId });
    }
    const changes = {
      ...(input.applicantName === undefined
        ? {}
        : { applicantName: input.applicantName }),
      ...(input.dateOfBirth === undefined
        ? {}
        : {
            dateOfBirth:
              input.dateOfBirth === null
                ? null
                : new Date(`${input.dateOfBirth}T00:00:00.000Z`),
          }),
      ...(input.gender === undefined ? {} : { gender: input.gender }),
      ...(input.guardianName === undefined
        ? {}
        : { guardianName: input.guardianName }),
      ...(input.guardianPhone === undefined
        ? {}
        : { guardianPhone: input.guardianPhone }),
      ...(input.guardianEmail === undefined
        ? {}
        : { guardianEmail: input.guardianEmail }),
      ...(input.previousSchool === undefined
        ? {}
        : { previousSchool: input.previousSchool }),
      ...(input.targetAcademicYearId === undefined
        ? {}
        : { targetAcademicYearId: input.targetAcademicYearId }),
      ...(input.targetClassId === undefined
        ? {}
        : { targetClassId: input.targetClassId }),
      ...(input.targetSectionId === undefined
        ? {}
        : { targetSectionId: input.targetSectionId }),
    };
    let outcome: "ok" | "not_found" | "conflict" | "not_draft";
    try {
      outcome = await this.repo.updateApplication(
        ctx,
        id,
        input.version,
        changes,
      );
    } catch (error) {
      throw translate(error) ?? error;
    }
    if (outcome === "not_found") throw new AppError("NOT_FOUND");
    if (outcome === "not_draft") {
      throw conflict("Only a draft application can be edited.");
    }
    if (outcome === "conflict") {
      throw conflict(
        "This application was updated by someone else. Reload and try again.",
      );
    }
    const row = await this.repo.findApplication(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");
    return toApplication(row);
  }

  async transition(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
    userId: string,
    input: AdmissionTransitionInput,
  ): Promise<AdmissionApplication> {
    const existing = await this.repo.findApplication(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");

    const allowed = ADMISSION_TRANSITIONS[existing.status] ?? [];
    if (!allowed.includes(input.to)) {
      throw conflict(
        `An application in "${existing.status}" cannot move to "${input.to}".`,
      );
    }
    if (input.to === "rejected" && input.decisionNote === undefined) {
      throw validation({
        decisionNote: "Explain why the application was rejected.",
      });
    }

    const now = new Date();
    if (input.to !== "approved") {
      let outcome: "ok" | "not_found" | "illegal_transition";
      try {
        outcome = await this.repo.transition(
          ctx,
          id,
          input.to as "submitted" | "under_review" | "rejected",
          {
            reviewedById: userId,
            ...(input.decisionNote === undefined
              ? {}
              : { decisionNote: input.decisionNote }),
            now,
          },
        );
      } catch (error) {
        throw translate(error) ?? error;
      }
      if (outcome === "not_found") throw new AppError("NOT_FOUND");
      if (outcome === "illegal_transition") {
        throw conflict("This status change is not allowed.");
      }
      const row = await this.repo.findApplication(ctx, id);
      if (row === null) throw new AppError("NOT_FOUND");
      return toApplication(row);
    }

    // Approval: placement overrides merge onto the application's targets.
    const academicYearId =
      input.placement?.academicYearId ?? existing.targetAcademicYearId;
    const classId = input.placement?.classId ?? existing.targetClassId;
    const sectionId =
      input.placement?.sectionId ?? existing.targetSectionId ?? null;
    await this.validateTarget(ctx, {
      academicYearId,
      classId,
      ...(sectionId === null ? {} : { sectionId }),
    });

    const year = schoolYear(now, "Asia/Dhaka");
    let outcome: { outcome: "ok" | "not_found" | "illegal_transition" };
    try {
      outcome = await this.repo.approveApplication(ctx, schoolId, id, {
        reviewedById: userId,
        ...(input.decisionNote === undefined
          ? {}
          : { decisionNote: input.decisionNote }),
        now,
        academicYearId,
        classId,
        sectionId,
        rollNo: input.placement?.rollNo ?? null,
        formatCode: (sequence) =>
          formatStudentCode("YYYY-NNNN", sequence, year),
        codeScope: studentCodeScope(year),
      });
    } catch (error) {
      throw translate(error) ?? error;
    }
    if (outcome.outcome === "not_found") throw new AppError("NOT_FOUND");
    if (outcome.outcome === "illegal_transition") {
      throw conflict("This status change is not allowed.");
    }
    const row = await this.repo.findApplication(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");
    return toApplication(row);
  }
}
