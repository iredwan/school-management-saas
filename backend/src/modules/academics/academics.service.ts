import { Inject, Injectable } from "@nestjs/common";
import type {
  AcademicYear,
  AcademicYearList,
  AcademicYearListQuery,
  AssignClassSubjectInput,
  Class,
  ClassList,
  ClassListQuery,
  ClassSubjectList,
  CreateAcademicYearInput,
  CreateClassInput,
  CreateSectionInput,
  CreateSubjectInput,
  Section,
  SectionList,
  SectionListQuery,
  Subject,
  SubjectList,
  SubjectListQuery,
  UpdateAcademicYearInput,
  UpdateClassInput,
  UpdateSectionInput,
  UpdateSubjectInput,
} from "@sms/contracts";
import { AppError } from "../../common/errors/app-error.js";
import { buildPageResult } from "../../common/pagination/pagination.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import {
  AcademicsRepository,
  type AcademicYearRow,
  type ClassRow,
  type SectionRow,
  type SubjectRow,
} from "./academics.repository.js";
import {
  isExclusionViolation,
  isForeignKeyViolation,
  isNotFoundError,
  uniqueIndex,
} from "./prisma-errors.js";

/** `YYYY-MM-DD` from a Prisma `@db.Date` value (stored as UTC midnight). */
export function dateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function toDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

const IN_USE_MESSAGE =
  "This record is used by other records. Deactivate it instead of deleting it.";

export function toAcademicYear(row: AcademicYearRow): AcademicYear {
  return {
    id: row.id,
    name: row.name,
    startsOn: dateOnly(row.startsOn),
    endsOn: dateOnly(row.endsOn),
    status: row.status as AcademicYear["status"],
    isCurrent: row.isCurrent,
    // The current year can never be deleted; later tasks add the tables that
    // reference an academic year to this flag as well.
    isReferenced: row.isCurrent,
  };
}

export function toClass(row: ClassRow): Class {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    isReferenced: row._count.sections > 0 || row._count.classSubjects > 0,
  };
}

export function toSection(row: SectionRow): Section {
  return {
    id: row.id,
    classId: row.classId,
    className: row.class.name,
    name: row.name,
    capacity: row.capacity,
    isActive: row.isActive,
    // No table references a section yet (student_enrollments / attendance
    // sessions land in P8/P9); the FK still blocks a delete that would orphan
    // rows once they exist.
    isReferenced: false,
  };
}

export function toSubject(row: SubjectRow): Subject {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    isActive: row.isActive,
    isReferenced: row._count.classSubjects > 0,
  };
}

function conflict(message: string): AppError {
  return new AppError("CONFLICT", message);
}

function validation(fieldErrors: Record<string, string>): AppError {
  return new AppError("VALIDATION_ERROR", undefined, { fieldErrors });
}

/** Maps a unique-constraint violation to a 422 with the offending field. */
function uniqueFieldError(error: unknown): AppError | null {
  const index = uniqueIndex(error);
  if (index === null) return null;
  if (index.includes("academic_years") && index.includes("name")) {
    return validation({
      name: "An academic year with this name already exists.",
    });
  }
  if (index.includes("academic_years_one_current")) {
    return conflict(
      "Another academic year was set as current at the same time.",
    );
  }
  if (index.includes("classes") && index.includes("code")) {
    return validation({ code: "This class code is already used." });
  }
  if (index.includes("classes") && index.includes("name")) {
    return validation({ name: "A class with this name already exists." });
  }
  if (index.includes("sections")) {
    return validation({
      name: "This class already has a section with that name.",
    });
  }
  if (index.includes("subjects") && index.includes("code")) {
    return validation({ code: "This subject code is already used." });
  }
  if (index.includes("class_subjects")) {
    return conflict("This subject is already assigned to the class.");
  }
  return conflict("A record with these values already exists.");
}

function translateMarker(error: unknown): AppError | null {
  if (isExclusionViolation(error)) {
    return validation({
      startsOn: "These dates overlap another academic year.",
    });
  }
  if (isForeignKeyViolation(error)) return conflict(IN_USE_MESSAGE);
  if (isNotFoundError(error)) return new AppError("NOT_FOUND");
  return uniqueFieldError(error);
}

/**
 * Academic structure service (P7-02): academic years, classes, sections,
 * subjects and the class ↔ subject links.
 *
 * Rules (US-010, Business Spec §7.2 "Class, Section, Subject"):
 * - one *current* academic year per school; date ranges never overlap;
 * - referenced records are never hard-deleted — the API answers 409 and the
 *   UI hides Delete; deactivation (flag or year status) is the normal path;
 * - a set-current call clears the previous year in the same transaction;
 * - every tenant-scoped query relies on the session-derived school id (S-03).
 */
@Injectable()
export class AcademicsService {
  constructor(
    @Inject(AcademicsRepository) private readonly repo: AcademicsRepository,
  ) {}

  // -------------------------------------------------------------------------
  // Academic years
  // -------------------------------------------------------------------------

  async listAcademicYears(
    ctx: TenantCtx,
    schoolId: string,
    query: AcademicYearListQuery,
  ): Promise<AcademicYearList> {
    const { rows, total } = await this.repo.listAcademicYears(
      ctx,
      schoolId,
      query,
    );
    return buildPageResult(rows.map(toAcademicYear), total, query);
  }

  async getAcademicYear(ctx: TenantCtx, id: string): Promise<AcademicYear> {
    const row = await this.repo.findAcademicYear(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");
    return toAcademicYear(row);
  }

  async createAcademicYear(
    ctx: TenantCtx,
    schoolId: string,
    input: CreateAcademicYearInput,
  ): Promise<AcademicYear> {
    try {
      const row = await this.repo.createAcademicYear(ctx, {
        schoolId,
        name: input.name,
        startsOn: toDate(input.startsOn),
        endsOn: toDate(input.endsOn),
      });
      return toAcademicYear(row);
    } catch (error) {
      throw translateMarker(error) ?? error;
    }
  }

  async updateAcademicYear(
    ctx: TenantCtx,
    id: string,
    input: UpdateAcademicYearInput,
  ): Promise<AcademicYear> {
    const existing = await this.repo.findAcademicYear(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");

    const startsOn = input.startsOn ?? dateOnly(existing.startsOn);
    const endsOn = input.endsOn ?? dateOnly(existing.endsOn);
    if (startsOn >= endsOn) {
      throw validation({
        endsOn: "The start date must be before the end date.",
      });
    }
    try {
      const row = await this.repo.updateAcademicYear(ctx, id, {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.startsOn === undefined ? {} : { startsOn: toDate(startsOn) }),
        ...(input.endsOn === undefined ? {} : { endsOn: toDate(endsOn) }),
        ...(input.status === undefined ? {} : { status: input.status }),
      });
      return toAcademicYear(row);
    } catch (error) {
      throw translateMarker(error) ?? error;
    }
  }

  async setCurrentAcademicYear(
    ctx: TenantCtx,
    id: string,
  ): Promise<AcademicYear> {
    try {
      const row = await this.repo.setCurrentAcademicYear(ctx, id);
      if (row === null) throw new AppError("NOT_FOUND");
      return toAcademicYear(row);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw translateMarker(error) ?? error;
    }
  }

  async deleteAcademicYear(ctx: TenantCtx, id: string): Promise<AcademicYear> {
    const existing = await this.repo.findAcademicYear(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    if (existing.isCurrent) {
      throw conflict(
        "The current academic year cannot be deleted. Set another year as current first.",
      );
    }
    try {
      await this.repo.deleteAcademicYear(ctx, id);
    } catch (error) {
      throw translateMarker(error) ?? error;
    }
    return toAcademicYear(existing);
  }

  // -------------------------------------------------------------------------
  // Classes
  // -------------------------------------------------------------------------

  async listClasses(
    ctx: TenantCtx,
    schoolId: string,
    query: ClassListQuery,
  ): Promise<ClassList> {
    const { rows, total } = await this.repo.listClasses(ctx, schoolId, query);
    return buildPageResult(rows.map(toClass), total, query);
  }

  async getClass(ctx: TenantCtx, id: string): Promise<Class> {
    const row = await this.repo.findClass(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");
    return toClass(row);
  }

  async createClass(
    ctx: TenantCtx,
    schoolId: string,
    input: CreateClassInput,
  ): Promise<Class> {
    try {
      const row = await this.repo.createClass(ctx, {
        schoolId,
        name: input.name,
        code: input.code.toUpperCase(),
        ...(input.sortOrder === undefined
          ? {}
          : { sortOrder: input.sortOrder }),
      });
      return toClass(row);
    } catch (error) {
      throw translateMarker(error) ?? error;
    }
  }

  async updateClass(
    ctx: TenantCtx,
    id: string,
    input: UpdateClassInput,
  ): Promise<Class> {
    const existing = await this.repo.findClass(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    try {
      const row = await this.repo.updateClass(ctx, id, {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.code === undefined ? {} : { code: input.code.toUpperCase() }),
        ...(input.sortOrder === undefined
          ? {}
          : { sortOrder: input.sortOrder }),
        ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
      });
      return toClass(row);
    } catch (error) {
      throw translateMarker(error) ?? error;
    }
  }

  async deleteClass(ctx: TenantCtx, id: string): Promise<Class> {
    const existing = await this.repo.findClass(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    if (existing._count.sections > 0 || existing._count.classSubjects > 0) {
      throw conflict(IN_USE_MESSAGE);
    }
    try {
      await this.repo.deleteClass(ctx, id);
    } catch (error) {
      throw translateMarker(error) ?? error;
    }
    return toClass(existing);
  }

  async listClassSubjects(
    ctx: TenantCtx,
    classId: string,
  ): Promise<ClassSubjectList> {
    const existing = await this.repo.findClass(ctx, classId);
    if (existing === null) throw new AppError("NOT_FOUND");
    const rows = await this.repo.listClassSubjects(ctx, classId);
    return { items: rows.map(toSubject) };
  }

  async assignClassSubject(
    ctx: TenantCtx,
    schoolId: string,
    classId: string,
    input: AssignClassSubjectInput,
  ): Promise<ClassSubjectList> {
    const existing = await this.repo.findClass(ctx, classId);
    if (existing === null) throw new AppError("NOT_FOUND");
    const subject = await this.repo.findSubject(ctx, input.subjectId);
    if (subject === null) throw new AppError("NOT_FOUND");
    try {
      const created = await this.repo.linkClassSubject(
        ctx,
        schoolId,
        classId,
        input.subjectId,
      );
      if (!created) {
        throw conflict("This subject is already assigned to the class.");
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw translateMarker(error) ?? error;
    }
    return this.listClassSubjects(ctx, classId);
  }

  async unassignClassSubject(
    ctx: TenantCtx,
    schoolId: string,
    classId: string,
    subjectId: string,
  ): Promise<ClassSubjectList> {
    const existing = await this.repo.findClass(ctx, classId);
    if (existing === null) throw new AppError("NOT_FOUND");
    const removed = await this.repo.unlinkClassSubject(
      ctx,
      schoolId,
      classId,
      subjectId,
    );
    if (!removed) throw new AppError("NOT_FOUND");
    return this.listClassSubjects(ctx, classId);
  }

  // -------------------------------------------------------------------------
  // Sections
  // -------------------------------------------------------------------------

  async listSections(
    ctx: TenantCtx,
    schoolId: string,
    query: SectionListQuery,
  ): Promise<SectionList> {
    const { rows, total } = await this.repo.listSections(ctx, schoolId, query);
    return buildPageResult(rows.map(toSection), total, query);
  }

  async getSection(ctx: TenantCtx, id: string): Promise<Section> {
    const row = await this.repo.findSection(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");
    return toSection(row);
  }

  async createSection(
    ctx: TenantCtx,
    schoolId: string,
    input: CreateSectionInput,
  ): Promise<Section> {
    const parent = await this.repo.findClass(ctx, input.classId);
    if (parent === null) throw new AppError("NOT_FOUND");
    try {
      const row = await this.repo.createSection(ctx, {
        schoolId,
        classId: input.classId,
        name: input.name,
        ...(input.capacity === undefined ? {} : { capacity: input.capacity }),
      });
      return toSection(row);
    } catch (error) {
      throw translateMarker(error) ?? error;
    }
  }

  async updateSection(
    ctx: TenantCtx,
    id: string,
    input: UpdateSectionInput,
  ): Promise<Section> {
    const existing = await this.repo.findSection(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    try {
      const row = await this.repo.updateSection(ctx, id, {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.capacity === undefined ? {} : { capacity: input.capacity }),
        ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
      });
      return toSection(row);
    } catch (error) {
      throw translateMarker(error) ?? error;
    }
  }

  async deleteSection(ctx: TenantCtx, id: string): Promise<Section> {
    const existing = await this.repo.findSection(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    try {
      await this.repo.deleteSection(ctx, id);
    } catch (error) {
      throw translateMarker(error) ?? error;
    }
    return toSection(existing);
  }

  // -------------------------------------------------------------------------
  // Subjects
  // -------------------------------------------------------------------------

  async listSubjects(
    ctx: TenantCtx,
    schoolId: string,
    query: SubjectListQuery,
  ): Promise<SubjectList> {
    const { rows, total } = await this.repo.listSubjects(ctx, schoolId, query);
    return buildPageResult(rows.map(toSubject), total, query);
  }

  async getSubject(ctx: TenantCtx, id: string): Promise<Subject> {
    const row = await this.repo.findSubject(ctx, id);
    if (row === null) throw new AppError("NOT_FOUND");
    return toSubject(row);
  }

  async createSubject(
    ctx: TenantCtx,
    schoolId: string,
    input: CreateSubjectInput,
  ): Promise<Subject> {
    try {
      const row = await this.repo.createSubject(ctx, {
        schoolId,
        name: input.name,
        code: input.code.toUpperCase(),
      });
      return toSubject(row);
    } catch (error) {
      throw translateMarker(error) ?? error;
    }
  }

  async updateSubject(
    ctx: TenantCtx,
    id: string,
    input: UpdateSubjectInput,
  ): Promise<Subject> {
    const existing = await this.repo.findSubject(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    try {
      const row = await this.repo.updateSubject(ctx, id, {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.code === undefined ? {} : { code: input.code.toUpperCase() }),
        ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
      });
      return toSubject(row);
    } catch (error) {
      throw translateMarker(error) ?? error;
    }
  }

  async deleteSubject(ctx: TenantCtx, id: string): Promise<Subject> {
    const existing = await this.repo.findSubject(ctx, id);
    if (existing === null) throw new AppError("NOT_FOUND");
    if (existing._count.classSubjects > 0) throw conflict(IN_USE_MESSAGE);
    try {
      await this.repo.deleteSubject(ctx, id);
    } catch (error) {
      throw translateMarker(error) ?? error;
    }
    return toSubject(existing);
  }
}
