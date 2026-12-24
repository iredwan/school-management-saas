import { Inject, Injectable } from "@nestjs/common";
import type {
  AcademicYearListQuery,
  ClassListQuery,
  SectionListQuery,
  SubjectListQuery,
} from "@sms/contracts";
import {
  escapeLike,
  paginationArgs,
} from "../../common/pagination/pagination.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import type { Prisma } from "../../generated/prisma/client.js";

/** Row shapes with the relation counts used to compute `isReferenced`. */
export const CLASS_INCLUDE = {
  _count: { select: { sections: true, classSubjects: true } },
} as const;

export const SUBJECT_INCLUDE = {
  _count: { select: { classSubjects: true } },
} as const;

export const SECTION_INCLUDE = {
  class: { select: { name: true } },
} as const;

type SortOrder = "asc" | "desc";

function trie(field: string, sortOrder: SortOrder): Record<string, SortOrder> {
  return { [field]: sortOrder };
}

function yearOrderBy(
  sortBy: string | undefined,
  sortOrder: SortOrder,
): Prisma.AcademicYearOrderByWithRelationInput[] {
  const field =
    sortBy === "startsOn" ||
    sortBy === "endsOn" ||
    sortBy === "status" ||
    sortBy === "createdAt"
      ? sortBy
      : "name";
  return [trie(field, sortOrder), { id: sortOrder }];
}

function classOrderBy(
  sortBy: string | undefined,
  sortOrder: SortOrder,
): Prisma.ClassOrderByWithRelationInput[] {
  const field =
    sortBy === "code" || sortBy === "sortOrder" || sortBy === "createdAt"
      ? sortBy
      : "name";
  return [trie(field, sortOrder), { id: sortOrder }];
}

function sectionOrderBy(
  sortBy: string | undefined,
  sortOrder: SortOrder,
): Prisma.SectionOrderByWithRelationInput[] {
  const field =
    sortBy === "capacity" || sortBy === "createdAt" ? sortBy : "name";
  return [trie(field, sortOrder), { id: sortOrder }];
}

function subjectOrderBy(
  sortBy: string | undefined,
  sortOrder: SortOrder,
): Prisma.SubjectOrderByWithRelationInput[] {
  const field = sortBy === "code" || sortBy === "createdAt" ? sortBy : "name";
  return [trie(field, sortOrder), { id: sortOrder }];
}

/**
 * Repository for the academic structure (P7-01/P7-02, 05_Schema §3.3). Every
 * statement runs through the tenant-scoped Prisma client (RLS) with the school
 * id derived from the session — never from request input (S-03).
 */
@Injectable()
export class AcademicsRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  // -------------------------------------------------------------------------
  // Academic years
  // -------------------------------------------------------------------------

  async listAcademicYears(
    ctx: TenantCtx,
    schoolId: string,
    query: AcademicYearListQuery,
  ): Promise<{ rows: AcademicYearRow[]; total: number }> {
    const escaped =
      query.search === undefined ? undefined : escapeLike(query.search);
    const where: Prisma.AcademicYearWhereInput = {
      schoolId,
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.isCurrent === undefined ? {} : { isCurrent: query.isCurrent }),
      ...(escaped === undefined
        ? {}
        : { name: { contains: escaped, mode: "insensitive" } }),
    };
    const args = paginationArgs(query);
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.academicYear.count({ where }),
        tx.academicYear.findMany({
          where,
          orderBy: yearOrderBy(query.sortBy, query.sortOrder),
          skip: args.skip,
          take: args.take,
        }),
      ]);
      return { rows, total };
    });
  }

  findAcademicYear(
    ctx: TenantCtx,
    id: string,
  ): Promise<AcademicYearRow | null> {
    return this.db.forTenant(ctx).academicYear.findUnique({ where: { id } });
  }

  createAcademicYear(
    ctx: TenantCtx,
    data: Prisma.AcademicYearUncheckedCreateInput,
  ): Promise<AcademicYearRow> {
    return this.db.forTenant(ctx).academicYear.create({ data });
  }

  updateAcademicYear(
    ctx: TenantCtx,
    id: string,
    data: Prisma.AcademicYearUpdateInput,
  ): Promise<AcademicYearRow> {
    return this.db.forTenant(ctx).academicYear.update({ where: { id }, data });
  }

  /**
   * Set-current pattern (one current year per school, partial unique index
   * `academic_years_one_current_key`): clear the previous current year and
   * flag the target inside ONE transaction. Returns null when the target row
   * does not exist in this tenant.
   */
  async setCurrentAcademicYear(
    ctx: TenantCtx,
    id: string,
  ): Promise<AcademicYearRow | null> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const target = await tx.academicYear.findUnique({ where: { id } });
      if (target === null) return null;
      await tx.academicYear.updateMany({
        where: { isCurrent: true, NOT: { id } },
        data: { isCurrent: false },
      });
      return tx.academicYear.update({
        where: { id },
        data: {
          isCurrent: true,
          ...(target.status === "planned" ? { status: "active" } : {}),
        },
      });
    });
  }

  async deleteAcademicYear(ctx: TenantCtx, id: string): Promise<void> {
    await this.db.forTenant(ctx).academicYear.delete({ where: { id } });
  }

  // -------------------------------------------------------------------------
  // Classes
  // -------------------------------------------------------------------------

  async listClasses(
    ctx: TenantCtx,
    schoolId: string,
    query: ClassListQuery,
  ): Promise<{ rows: ClassRow[]; total: number }> {
    const escaped =
      query.search === undefined ? undefined : escapeLike(query.search);
    const where: Prisma.ClassWhereInput = {
      schoolId,
      ...(query.isActive === undefined ? {} : { isActive: query.isActive }),
      ...(escaped === undefined
        ? {}
        : {
            OR: [
              { name: { contains: escaped, mode: "insensitive" } },
              { code: { contains: escaped, mode: "insensitive" } },
            ],
          }),
    };
    const args = paginationArgs(query);
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.class.count({ where }),
        tx.class.findMany({
          where,
          include: CLASS_INCLUDE,
          orderBy: classOrderBy(query.sortBy, query.sortOrder),
          skip: args.skip,
          take: args.take,
        }),
      ]);
      return { rows, total };
    });
  }

  findClass(ctx: TenantCtx, id: string): Promise<ClassRow | null> {
    return this.db
      .forTenant(ctx)
      .class.findUnique({ where: { id }, include: CLASS_INCLUDE });
  }

  createClass(
    ctx: TenantCtx,
    data: Prisma.ClassUncheckedCreateInput,
  ): Promise<ClassRow> {
    return this.db
      .forTenant(ctx)
      .class.create({ data, include: CLASS_INCLUDE });
  }

  updateClass(
    ctx: TenantCtx,
    id: string,
    data: Prisma.ClassUpdateInput,
  ): Promise<ClassRow> {
    return this.db
      .forTenant(ctx)
      .class.update({ where: { id }, data, include: CLASS_INCLUDE });
  }

  async deleteClass(ctx: TenantCtx, id: string): Promise<void> {
    await this.db.forTenant(ctx).class.delete({ where: { id } });
  }

  // -------------------------------------------------------------------------
  // Sections
  // -------------------------------------------------------------------------

  async listSections(
    ctx: TenantCtx,
    schoolId: string,
    query: SectionListQuery,
  ): Promise<{ rows: SectionRow[]; total: number }> {
    const escaped =
      query.search === undefined ? undefined : escapeLike(query.search);
    const where: Prisma.SectionWhereInput = {
      schoolId,
      ...(query.classId === undefined ? {} : { classId: query.classId }),
      ...(query.isActive === undefined ? {} : { isActive: query.isActive }),
      ...(escaped === undefined
        ? {}
        : { name: { contains: escaped, mode: "insensitive" } }),
    };
    const args = paginationArgs(query);
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.section.count({ where }),
        tx.section.findMany({
          where,
          include: SECTION_INCLUDE,
          orderBy: sectionOrderBy(query.sortBy, query.sortOrder),
          skip: args.skip,
          take: args.take,
        }),
      ]);
      return { rows, total };
    });
  }

  findSection(ctx: TenantCtx, id: string): Promise<SectionRow | null> {
    return this.db
      .forTenant(ctx)
      .section.findUnique({ where: { id }, include: SECTION_INCLUDE });
  }

  createSection(
    ctx: TenantCtx,
    data: Prisma.SectionUncheckedCreateInput,
  ): Promise<SectionRow> {
    return this.db
      .forTenant(ctx)
      .section.create({ data, include: SECTION_INCLUDE });
  }

  updateSection(
    ctx: TenantCtx,
    id: string,
    data: Prisma.SectionUpdateInput,
  ): Promise<SectionRow> {
    return this.db
      .forTenant(ctx)
      .section.update({ where: { id }, data, include: SECTION_INCLUDE });
  }

  async deleteSection(ctx: TenantCtx, id: string): Promise<void> {
    await this.db.forTenant(ctx).section.delete({ where: { id } });
  }

  // -------------------------------------------------------------------------
  // Subjects + class ↔ subject links
  // -------------------------------------------------------------------------

  async listSubjects(
    ctx: TenantCtx,
    schoolId: string,
    query: SubjectListQuery,
  ): Promise<{ rows: SubjectRow[]; total: number }> {
    const escaped =
      query.search === undefined ? undefined : escapeLike(query.search);
    const where: Prisma.SubjectWhereInput = {
      schoolId,
      ...(query.isActive === undefined ? {} : { isActive: query.isActive }),
      ...(escaped === undefined
        ? {}
        : {
            OR: [
              { name: { contains: escaped, mode: "insensitive" } },
              { code: { contains: escaped, mode: "insensitive" } },
            ],
          }),
    };
    const args = paginationArgs(query);
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.subject.count({ where }),
        tx.subject.findMany({
          where,
          include: SUBJECT_INCLUDE,
          orderBy: subjectOrderBy(query.sortBy, query.sortOrder),
          skip: args.skip,
          take: args.take,
        }),
      ]);
      return { rows, total };
    });
  }

  findSubject(ctx: TenantCtx, id: string): Promise<SubjectRow | null> {
    return this.db
      .forTenant(ctx)
      .subject.findUnique({ where: { id }, include: SUBJECT_INCLUDE });
  }

  createSubject(
    ctx: TenantCtx,
    data: Prisma.SubjectUncheckedCreateInput,
  ): Promise<SubjectRow> {
    return this.db
      .forTenant(ctx)
      .subject.create({ data, include: SUBJECT_INCLUDE });
  }

  updateSubject(
    ctx: TenantCtx,
    id: string,
    data: Prisma.SubjectUpdateInput,
  ): Promise<SubjectRow> {
    return this.db
      .forTenant(ctx)
      .subject.update({ where: { id }, data, include: SUBJECT_INCLUDE });
  }

  async deleteSubject(ctx: TenantCtx, id: string): Promise<void> {
    await this.db.forTenant(ctx).subject.delete({ where: { id } });
  }

  /** Subjects linked to one class (ordered by name). */
  listClassSubjects(ctx: TenantCtx, classId: string): Promise<SubjectRow[]> {
    return this.db.forTenant(ctx).subject.findMany({
      where: { classSubjects: { some: { classId } } },
      include: SUBJECT_INCLUDE,
      orderBy: [{ name: "asc" }],
    });
  }

  /** Idempotent link; returns false when the pair already exists. */
  async linkClassSubject(
    ctx: TenantCtx,
    schoolId: string,
    classId: string,
    subjectId: string,
  ): Promise<boolean> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const existing = await tx.classSubject.findUnique({
        where: { schoolId_classId_subjectId: { schoolId, classId, subjectId } },
      });
      if (existing !== null) return false;
      await tx.classSubject.create({ data: { schoolId, classId, subjectId } });
      return true;
    });
  }

  async unlinkClassSubject(
    ctx: TenantCtx,
    schoolId: string,
    classId: string,
    subjectId: string,
  ): Promise<boolean> {
    const result = await this.db.forTenant(ctx).classSubject.deleteMany({
      where: { schoolId, classId, subjectId },
    });
    return result.count === 1;
  }
}

export interface AcademicYearRow {
  readonly id: string;
  readonly schoolId: string;
  readonly name: string;
  readonly startsOn: Date;
  readonly endsOn: Date;
  readonly status: string;
  readonly isCurrent: boolean;
}

export interface ClassRow {
  readonly id: string;
  readonly schoolId: string;
  readonly name: string;
  readonly code: string;
  readonly sortOrder: number;
  readonly isActive: boolean;
  readonly _count: {
    readonly sections: number;
    readonly classSubjects: number;
  };
}

export interface SectionRow {
  readonly id: string;
  readonly schoolId: string;
  readonly classId: string;
  readonly name: string;
  readonly capacity: number | null;
  readonly isActive: boolean;
  readonly class: { readonly name: string };
}

export interface SubjectRow {
  readonly id: string;
  readonly schoolId: string;
  readonly name: string;
  readonly code: string;
  readonly isActive: boolean;
  readonly _count: { readonly classSubjects: number };
}
