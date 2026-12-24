import { Inject, Injectable } from "@nestjs/common";
import type {
  CreateStudentInput,
  DuplicateSuspectList,
  DuplicateSuspectQuery,
  EnrollmentList,
  EnrollmentSummary,
  Student,
  StudentList,
  StudentListQuery,
  StudentPhotoInput,
  UpdateStudentInput,
} from "@sms/contracts";
import type { Role } from "@sms/contracts/permissions";
import {
  isCheckViolation,
  isForeignKeyViolation,
  uniqueIndex,
} from "../../common/database/prisma-errors.js";
import { AppError } from "../../common/errors/app-error.js";
import { buildPageResult } from "../../common/pagination/pagination.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import {
  formatStudentCode,
  schoolYear,
  studentCodeScope,
} from "./student-code.js";
import {
  StudentsRepository,
  type AssignmentScope,
  type EnrollmentRow,
  type StudentDetailRow,
  type StudentListRow,
} from "./students.repository.js";
import {
  conflict,
  dateOnly,
  validation,
} from "../../common/http/tenant-helpers.js";

function toEnrollmentSummary(row: EnrollmentRow): EnrollmentSummary {
  return {
    enrollmentId: row.id,
    academicYearId: row.academicYearId,
    academicYearName: row.academicYear.name,
    classId: row.classId,
    className: row.class.name,
    sectionId: row.sectionId,
    sectionName: row.section?.name ?? null,
    rollNo: row.rollNo,
    status: row.status,
    startedOn: row.startedOn === null ? null : dateOnly(row.startedOn),
    endedOn: row.endedOn === null ? null : dateOnly(row.endedOn),
    promotedFromEnrollmentId: row.promotedFromEnrollmentId,
  };
}

export function toStudent(row: StudentDetailRow): Student {
  return {
    id: row.id,
    studentCode: row.studentCode,
    fullName: row.fullName,
    dateOfBirth: row.dateOfBirth === null ? null : dateOnly(row.dateOfBirth),
    gender: row.gender,
    phone: row.phone,
    address: row.address,
    status: row.status,
    admittedOn: row.admittedOn === null ? null : dateOnly(row.admittedOn),
    photoFileId: row.photoFileId,
    version: row.version,
    guardians: row.guardians.map((link) => ({
      guardianId: link.guardian.id,
      fullName: link.guardian.fullName,
      phone: link.guardian.phone,
      email: link.guardian.email,
      address: link.guardian.address,
      relation: link.relation,
      isPrimary: link.isPrimary,
    })),
    currentEnrollment:
      row.enrollments[0] === undefined
        ? null
        : toEnrollmentSummary(row.enrollments[0]),
    createdAt: row.createdAt.toISOString(),
  };
}

export function toStudentListItem(row: StudentListRow): {
  id: string;
  studentCode: string;
  fullName: string;
  gender: Student["gender"];
  dateOfBirth: string | null;
  status: Student["status"];
  admittedOn: string | null;
  photoFileId: string | null;
  academicYearId: string | null;
  className: string | null;
  sectionId: string | null;
  sectionName: string | null;
  rollNo: number | null;
  guardianName: string | null;
  guardianPhone: string | null;
} {
  const enrollment = row.enrollments[0];
  const guardian = row.guardians[0];
  return {
    id: row.id,
    studentCode: row.studentCode,
    fullName: row.fullName,
    gender: row.gender,
    dateOfBirth: row.dateOfBirth === null ? null : dateOnly(row.dateOfBirth),
    status: row.status,
    admittedOn: row.admittedOn === null ? null : dateOnly(row.admittedOn),
    photoFileId: row.photoFileId,
    academicYearId: enrollment?.academicYearId ?? null,
    className: enrollment?.class.name ?? null,
    sectionId: enrollment?.sectionId ?? null,
    sectionName: enrollment?.section?.name ?? null,
    rollNo: enrollment?.rollNo ?? null,
    guardianName: guardian?.guardian.fullName ?? null,
    guardianPhone: guardian?.guardian.phone ?? null,
  };
}

function translate(error: unknown): AppError | null {
  const index = uniqueIndex(error);
  if (index !== null) {
    if (index.includes("students") && index.includes("student_code")) {
      return validation({
        studentCode: "This student ID is already used in this school.",
      });
    }
    if (index.includes("student_enrollments_active_year")) {
      return conflict(
        "This student already has an active enrollment for that academic year.",
      );
    }
    if (index.includes("student_enrollments_section_roll")) {
      return validation({
        rollNo: "This roll number is already taken in that section.",
      });
    }
    if (index.includes("student_guardians_one_primary")) {
      return validation({ guardians: "Only one guardian can be primary." });
    }
    return conflict("A record with these values already exists.");
  }
  if (isForeignKeyViolation(error)) {
    return validation({
      enrollment: "The selected class, section or academic year is not valid.",
    });
  }
  if (isCheckViolation(error)) {
    return validation({
      dateOfBirth:
        "Check the submitted values (for example the date of birth).",
    });
  }
  return null;
}

/** Today as a `YYYY-MM-DD` string (date of birth must be in the past). */
function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Students service (P8-03/P8-04, US-020/US-021).
 *
 * - list: server-side search/filter/sort/page; a teacher only sees students
 *   inside their active assignment scopes (US-022);
 * - create: optional duplicate-suspect warning requires `confirmDuplicate`
 *   (US-020), student code from number_sequences or a manual override (D-9),
 *   guardians + first enrollment created in one transaction;
 * - update: optimistic `version` (stale → 409);
 * - deactivate/reactivate keep the enrollment history untouched.
 */
@Injectable()
export class StudentsService {
  constructor(
    @Inject(StudentsRepository) private readonly repo: StudentsRepository,
  ) {}

  private async resolveScopes(
    ctx: TenantCtx,
    userId: string,
    role: Role | undefined,
  ): Promise<readonly AssignmentScope[] | null> {
    if (role !== "teacher") return null;
    return this.repo.listTeacherScopes(ctx, userId);
  }

  async listStudents(
    ctx: TenantCtx,
    schoolId: string,
    query: StudentListQuery,
    role: Role | undefined,
    userId: string,
  ): Promise<StudentList> {
    const scopes = await this.resolveScopes(ctx, userId, role);
    const { rows, total } = await this.repo.listStudents(
      ctx,
      schoolId,
      query,
      scopes,
    );
    return buildPageResult(rows.map(toStudentListItem), total, query);
  }

  async getStudent(
    ctx: TenantCtx,
    id: string,
    role: Role | undefined,
    userId: string,
  ): Promise<Student> {
    const row = await this.repo.findStudent(ctx, id);
    if (row === null || row.deletedAt !== null) throw new AppError("NOT_FOUND");
    const scopes = await this.resolveScopes(ctx, userId, role);
    if (scopes !== null) {
      const visible = await this.repo.isStudentInScope(ctx, id, scopes);
      if (!visible) throw new AppError("NOT_FOUND");
    }
    return toStudent(row);
  }

  async listEnrollments(
    ctx: TenantCtx,
    id: string,
    role: Role | undefined,
    userId: string,
  ): Promise<EnrollmentList> {
    const row = await this.repo.findStudent(ctx, id);
    if (row === null || row.deletedAt !== null) throw new AppError("NOT_FOUND");
    const scopes = await this.resolveScopes(ctx, userId, role);
    if (scopes !== null) {
      const visible = await this.repo.isStudentInScope(ctx, id, scopes);
      if (!visible) throw new AppError("NOT_FOUND");
    }
    const rows = await this.repo.listEnrollments(ctx, id);
    return { items: rows.map(toEnrollmentSummary) };
  }

  private validateDateOfBirth(dateOfBirth: string | undefined): void {
    if (dateOfBirth === undefined) return;
    if (dateOfBirth >= todayIso()) {
      throw validation({
        dateOfBirth: "The date of birth must be in the past.",
      });
    }
  }

  private async validateEnrollment(
    ctx: TenantCtx,
    enrollment: {
      academicYearId: string;
      classId: string;
      sectionId?: string;
    },
  ): Promise<void> {
    const [year, klass, section] = await Promise.all([
      this.repo.findAcademicYear(ctx, enrollment.academicYearId),
      this.repo.findClass(ctx, enrollment.classId),
      enrollment.sectionId === undefined
        ? Promise.resolve(null)
        : this.repo.findSection(ctx, enrollment.sectionId),
    ]);
    const fieldErrors: Record<string, string> = {};
    if (year === null) {
      fieldErrors.academicYearId = "Choose a valid academic year.";
    }
    if (klass === null) fieldErrors.classId = "Choose a valid class.";
    if (enrollment.sectionId !== undefined) {
      if (section === null) {
        fieldErrors.sectionId = "Choose a valid section.";
      } else if (section.classId !== enrollment.classId) {
        fieldErrors.sectionId = "The section belongs to another class.";
      }
    }
    if (Object.keys(fieldErrors).length > 0) throw validation(fieldErrors);
  }

  async createStudent(
    ctx: TenantCtx,
    schoolId: string,
    input: CreateStudentInput,
  ): Promise<Student> {
    this.validateDateOfBirth(input.dateOfBirth);
    const guardians = input.guardians ?? [];
    const primaryCount = guardians.filter((g) => g.isPrimary === true).length;
    if (primaryCount > 1) {
      throw validation({ guardians: "Only one guardian can be primary." });
    }

    // Duplicate-suspect warning (US-020): same name + DOB or the same
    // guardian phone. A hard block is never applied — the caller confirms.
    const primaryPhone = guardians.find((g) => g.phone !== undefined)?.phone;
    if (
      input.confirmDuplicate !== true &&
      (input.dateOfBirth !== undefined || primaryPhone !== undefined)
    ) {
      const suspects = await this.repo.findDuplicateSuspects(ctx, schoolId, {
        fullName: input.fullName,
        ...(input.dateOfBirth === undefined
          ? {}
          : { dateOfBirth: input.dateOfBirth }),
        ...(primaryPhone === undefined ? {} : { guardianPhone: primaryPhone }),
      });
      if (suspects.length > 0) {
        throw conflict(
          "A student with the same name and date of birth, or the same guardian phone, already exists. Confirm to create anyway.",
        );
      }
    }

    if (input.enrollment !== undefined) {
      await this.validateEnrollment(ctx, input.enrollment);
    }

    const { studentCodeFormat, timezone } =
      await this.repo.findSchoolCodeSettings(ctx, schoolId);
    const year = schoolYear(new Date(), timezone);

    try {
      const row = await this.repo.createStudent(ctx, schoolId, {
        fields: {
          fullName: input.fullName,
          ...(input.dateOfBirth === undefined
            ? {}
            : { dateOfBirth: new Date(`${input.dateOfBirth}T00:00:00.000Z`) }),
          ...(input.gender === undefined ? {} : { gender: input.gender }),
          ...(input.phone === undefined ? {} : { phone: input.phone }),
          ...(input.address === undefined ? {} : { address: input.address }),
          ...(input.admittedOn === undefined
            ? {}
            : { admittedOn: new Date(`${input.admittedOn}T00:00:00.000Z`) }),
        },
        ...(input.studentCode === undefined
          ? {}
          : { manualCode: input.studentCode }),
        formatCode: (sequence) =>
          formatStudentCode(studentCodeFormat, sequence, year),
        codeScope: studentCodeScope(year),
        guardians,
        ...(input.enrollment === undefined
          ? {}
          : { enrollment: input.enrollment }),
      });
      return toStudent(row);
    } catch (error) {
      throw translate(error) ?? error;
    }
  }

  async updateStudent(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
    input: UpdateStudentInput,
  ): Promise<Student> {
    this.validateDateOfBirth(input.dateOfBirth ?? undefined);
    if (input.guardians !== undefined) {
      const primaryCount = input.guardians.filter(
        (g) => g.isPrimary === true,
      ).length;
      if (primaryCount > 1) {
        throw validation({ guardians: "Only one guardian can be primary." });
      }
    }
    const changes = {
      ...(input.fullName === undefined ? {} : { fullName: input.fullName }),
      ...(input.dateOfBirth === undefined
        ? {}
        : {
            dateOfBirth:
              input.dateOfBirth === null
                ? null
                : new Date(`${input.dateOfBirth}T00:00:00.000Z`),
          }),
      ...(input.gender === undefined ? {} : { gender: input.gender }),
      ...(input.phone === undefined ? {} : { phone: input.phone }),
      ...(input.address === undefined ? {} : { address: input.address }),
      ...(input.admittedOn === undefined
        ? {}
        : {
            admittedOn:
              input.admittedOn === null
                ? null
                : new Date(`${input.admittedOn}T00:00:00.000Z`),
          }),
    };
    let outcome: "ok" | "not_found" | "conflict";
    try {
      outcome = await this.repo.updateStudent(
        ctx,
        schoolId,
        id,
        input.version,
        changes,
        input.guardians,
      );
    } catch (error) {
      throw translate(error) ?? error;
    }
    if (outcome === "not_found") throw new AppError("NOT_FOUND");
    if (outcome === "conflict") {
      throw conflict(
        "This student was updated by someone else. Reload and try again.",
      );
    }
    const row = await this.repo.findStudent(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");
    return toStudent(row);
  }

  async setActive(
    ctx: TenantCtx,
    id: string,
    active: boolean,
  ): Promise<Student> {
    const row = await this.repo.setStudentStatus(
      ctx,
      id,
      active ? "active" : "inactive",
    );
    if (row === null) throw new AppError("NOT_FOUND");
    return toStudent(row);
  }

  async duplicateSuspects(
    ctx: TenantCtx,
    schoolId: string,
    query: DuplicateSuspectQuery,
  ): Promise<DuplicateSuspectList> {
    const rows = await this.repo.findDuplicateSuspects(ctx, schoolId, query);
    return {
      items: rows.map((row) => ({
        id: row.id,
        studentCode: row.studentCode,
        fullName: row.fullName,
        dateOfBirth:
          row.dateOfBirth === null ? null : dateOnly(row.dateOfBirth),
        guardianPhone: row.guardians[0]?.guardian.phone ?? null,
      })),
    };
  }

  /** P8-04: links an uploaded ready image file as the student photo. */
  async setPhoto(
    ctx: TenantCtx,
    id: string,
    input: StudentPhotoInput,
  ): Promise<Student> {
    const student = await this.repo.findStudent(ctx, id);
    if (student === null || student.deletedAt !== null) {
      throw new AppError("NOT_FOUND");
    }
    const file = await this.repo.findFileForPhoto(ctx, input.fileId);
    if (file === null) throw new AppError("NOT_FOUND");
    if (file.status !== "ready") {
      throw validation({ fileId: "The file is not ready yet." });
    }
    if (!file.mimeType.startsWith("image/")) {
      throw validation({ fileId: "Choose an image file for the photo." });
    }
    const row = await this.repo.setPhoto(ctx, id, input.fileId);
    if (row === null) throw new AppError("NOT_FOUND");
    return toStudent(row);
  }
}
