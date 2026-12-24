import { Inject, Injectable } from "@nestjs/common";
import type {
  CreateTeacherAssignmentInput,
  CreateTeacherInput,
  Teacher,
  TeacherAssignmentList,
  TeacherList,
  TeacherListQuery,
  TeacherPhotoInput,
  UpdateTeacherInput,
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
  TeachersRepository,
  type AssignmentRow,
  type TeacherRow,
} from "./teachers.repository.js";

function toAssignment(row: AssignmentRow) {
  return {
    id: row.id,
    teacherId: row.teacherId,
    academicYearId: row.academicYearId,
    academicYearName: row.academicYear.name,
    classId: row.classId,
    className: row.class.name,
    sectionId: row.sectionId,
    sectionName: row.section?.name ?? null,
    subjectId: row.subjectId,
    subjectName: row.subject?.name ?? null,
    isClassTeacher: row.isClassTeacher,
    isActive: row.isActive,
  };
}

export function toTeacher(row: TeacherRow): Teacher {
  return {
    id: row.id,
    employeeCode: row.employeeCode,
    fullName: row.fullName,
    phone: row.phone,
    email: row.email,
    joinedOn: row.joinedOn === null ? null : dateOnly(row.joinedOn),
    status: row.status === "active" ? "active" : "inactive",
    userId: row.userId,
    photoFileId: row.photoFileId,
    version: row.version,
    activeAssignments: row.assignments.length,
    createdAt: row.createdAt.toISOString(),
  };
}

function translate(error: unknown): AppError | null {
  const index = uniqueIndex(error);
  if (index !== null) {
    if (index.includes("teachers") && index.includes("employee_code")) {
      return validation({
        employeeCode: "This employee code is already used in this school.",
      });
    }
    if (index.includes("teachers_school_user")) {
      return validation({
        userId: "This login account is already linked to another teacher.",
      });
    }
    if (index.includes("teacher_assignments_unique_scope")) {
      return conflict("This assignment already exists for the teacher.");
    }
    return conflict("A record with these values already exists.");
  }
  if (isForeignKeyViolation(error)) {
    return validation({
      assignment: "The selected year, class, section or subject is not valid.",
    });
  }
  if (isCheckViolation(error)) {
    return validation({ status: "Check the submitted values." });
  }
  return null;
}

/**
 * Teachers service (P8-05, US-022): teacher profiles, the optional link to a
 * login account, and class/section/subject assignments that gate what a
 * teacher may see. Deactivation closes assignments but keeps the history.
 */
@Injectable()
export class TeachersService {
  constructor(
    @Inject(TeachersRepository) private readonly repo: TeachersRepository,
  ) {}

  async listTeachers(
    ctx: TenantCtx,
    schoolId: string,
    query: TeacherListQuery,
  ): Promise<TeacherList> {
    const { rows, total } = await this.repo.listTeachers(ctx, schoolId, query);
    return buildPageResult(rows.map(toTeacher), total, query);
  }

  async getTeacher(ctx: TenantCtx, id: string): Promise<Teacher> {
    const row = await this.repo.findTeacher(ctx, id);
    if (row === null || row.deletedAt !== null) throw new AppError("NOT_FOUND");
    return toTeacher(row);
  }

  private async validateUserId(
    ctx: TenantCtx,
    schoolId: string,
    userId: string | undefined,
  ): Promise<void> {
    if (userId === undefined) return;
    const membership = await this.repo.findMembership(ctx, schoolId, userId);
    if (membership === null || membership.status !== "active") {
      throw validation({
        userId: "Choose an active member of this school to link.",
      });
    }
  }

  async createTeacher(
    ctx: TenantCtx,
    schoolId: string,
    input: CreateTeacherInput,
  ): Promise<Teacher> {
    await this.validateUserId(ctx, schoolId, input.userId);
    try {
      const row = await this.repo.createTeacher(ctx, {
        schoolId,
        employeeCode: input.employeeCode.toUpperCase(),
        fullName: input.fullName,
        ...(input.phone === undefined ? {} : { phone: input.phone }),
        ...(input.email === undefined ? {} : { email: input.email }),
        ...(input.joinedOn === undefined
          ? {}
          : { joinedOn: new Date(`${input.joinedOn}T00:00:00.000Z`) }),
        ...(input.userId === undefined ? {} : { userId: input.userId }),
      });
      return toTeacher(row);
    } catch (error) {
      throw translate(error) ?? error;
    }
  }

  async updateTeacher(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
    input: UpdateTeacherInput,
  ): Promise<Teacher> {
    if (input.userId !== undefined && input.userId !== null) {
      await this.validateUserId(ctx, schoolId, input.userId);
    }
    const changes = {
      ...(input.employeeCode === undefined
        ? {}
        : { employeeCode: input.employeeCode.toUpperCase() }),
      ...(input.fullName === undefined ? {} : { fullName: input.fullName }),
      ...(input.phone === undefined ? {} : { phone: input.phone }),
      ...(input.email === undefined ? {} : { email: input.email }),
      ...(input.joinedOn === undefined
        ? {}
        : {
            joinedOn:
              input.joinedOn === null
                ? null
                : new Date(`${input.joinedOn}T00:00:00.000Z`),
          }),
      ...(input.userId === undefined ? {} : { userId: input.userId }),
    };
    let outcome: "ok" | "not_found" | "conflict";
    try {
      outcome = await this.repo.updateTeacher(ctx, id, input.version, changes);
    } catch (error) {
      throw translate(error) ?? error;
    }
    if (outcome === "not_found") throw new AppError("NOT_FOUND");
    if (outcome === "conflict") {
      throw conflict(
        "This teacher was updated by someone else. Reload and try again.",
      );
    }
    const row = await this.repo.findTeacher(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");
    return toTeacher(row);
  }

  async setActive(
    ctx: TenantCtx,
    id: string,
    active: boolean,
  ): Promise<Teacher> {
    const row = await this.repo.setStatus(
      ctx,
      id,
      active ? "active" : "inactive",
    );
    if (row === null) throw new AppError("NOT_FOUND");
    return toTeacher(row);
  }

  async listAssignments(
    ctx: TenantCtx,
    teacherId: string,
  ): Promise<TeacherAssignmentList> {
    const teacher = await this.repo.findTeacher(ctx, teacherId);
    if (teacher === null || teacher.deletedAt !== null) {
      throw new AppError("NOT_FOUND");
    }
    const rows = await this.repo.listAssignments(ctx, teacherId);
    return { items: rows.map(toAssignment) };
  }

  private async validateAssignment(
    ctx: TenantCtx,
    input: CreateTeacherAssignmentInput,
  ): Promise<void> {
    const [year, klass, section, subject] = await Promise.all([
      this.repo.findAcademicYear(ctx, input.academicYearId),
      this.repo.findClass(ctx, input.classId),
      input.sectionId === undefined
        ? Promise.resolve(null)
        : this.repo.findSection(ctx, input.sectionId),
      input.subjectId === undefined
        ? Promise.resolve(null)
        : this.repo.findSubject(ctx, input.subjectId),
    ]);
    const fieldErrors: Record<string, string> = {};
    if (year === null)
      fieldErrors.academicYearId = "Choose a valid academic year.";
    if (klass === null) fieldErrors.classId = "Choose a valid class.";
    if (input.sectionId !== undefined) {
      if (section === null) fieldErrors.sectionId = "Choose a valid section.";
      else if (section.classId !== input.classId) {
        fieldErrors.sectionId = "The section belongs to another class.";
      }
    }
    if (input.subjectId !== undefined && subject === null) {
      fieldErrors.subjectId = "Choose a valid subject.";
    }
    if (Object.keys(fieldErrors).length > 0) throw validation(fieldErrors);
  }

  async createAssignment(
    ctx: TenantCtx,
    schoolId: string,
    teacherId: string,
    input: CreateTeacherAssignmentInput,
  ): Promise<TeacherAssignmentList> {
    const teacher = await this.repo.findTeacher(ctx, teacherId);
    if (teacher === null || teacher.deletedAt !== null) {
      throw new AppError("NOT_FOUND");
    }
    await this.validateAssignment(ctx, input);
    try {
      await this.repo.createAssignment(ctx, {
        schoolId,
        teacherId,
        academicYearId: input.academicYearId,
        classId: input.classId,
        ...(input.sectionId === undefined
          ? {}
          : { sectionId: input.sectionId }),
        ...(input.subjectId === undefined
          ? {}
          : { subjectId: input.subjectId }),
        ...(input.isClassTeacher === undefined
          ? {}
          : { isClassTeacher: input.isClassTeacher }),
      });
    } catch (error) {
      throw translate(error) ?? error;
    }
    return this.listAssignments(ctx, teacherId);
  }

  async removeAssignment(
    ctx: TenantCtx,
    teacherId: string,
    assignmentId: string,
  ): Promise<TeacherAssignmentList> {
    const teacher = await this.repo.findTeacher(ctx, teacherId);
    if (teacher === null || teacher.deletedAt !== null) {
      throw new AppError("NOT_FOUND");
    }
    const removed = await this.repo.removeAssignment(
      ctx,
      teacherId,
      assignmentId,
    );
    if (!removed) throw new AppError("NOT_FOUND");
    return this.listAssignments(ctx, teacherId);
  }

  /** P8-04: links an uploaded ready image file as the teacher photo. */
  async setPhoto(
    ctx: TenantCtx,
    id: string,
    input: TeacherPhotoInput,
  ): Promise<Teacher> {
    const teacher = await this.repo.findTeacher(ctx, id);
    if (teacher === null || teacher.deletedAt !== null) {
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
    return toTeacher(row);
  }
}
