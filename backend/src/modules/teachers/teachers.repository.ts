import { Inject, Injectable } from "@nestjs/common";
import type { TeacherListQuery } from "@sms/contracts";
import {
  escapeLike,
  paginationArgs,
} from "../../common/pagination/pagination.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import type { Prisma } from "../../generated/prisma/client.js";

export const TEACHER_INCLUDE = {
  assignments: {
    where: { isActive: true },
    select: { id: true },
  },
} as const;

export const ASSIGNMENT_INCLUDE = {
  academicYear: { select: { name: true } },
  class: { select: { name: true } },
  section: { select: { name: true } },
  subject: { select: { name: true } },
} as const;

export type TeacherRow = Prisma.TeacherGetPayload<{
  include: typeof TEACHER_INCLUDE;
}>;

export type AssignmentRow = Prisma.TeacherAssignmentGetPayload<{
  include: typeof ASSIGNMENT_INCLUDE;
}>;

type SortOrder = "asc" | "desc";

function teacherOrderBy(
  sortBy: string | undefined,
  sortOrder: SortOrder,
): Prisma.TeacherOrderByWithRelationInput[] {
  const field =
    sortBy === "employeeCode" || sortBy === "joinedOn" || sortBy === "createdAt"
      ? sortBy
      : "fullName";
  return [{ [field]: sortOrder }, { id: sortOrder }];
}

/**
 * Repository for teacher profiles and their class/section/subject assignments
 * (P8-05, 05_Schema §3.4). Tenant-scoped Prisma client only (RLS).
 */
@Injectable()
export class TeachersRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  async listTeachers(
    ctx: TenantCtx,
    schoolId: string,
    query: TeacherListQuery,
  ): Promise<{ rows: TeacherRow[]; total: number }> {
    const escaped =
      query.search === undefined ? undefined : escapeLike(query.search);
    const and: Prisma.TeacherWhereInput[] = [{ schoolId, deletedAt: null }];
    if (query.status !== undefined) and.push({ status: query.status });

    const assignmentFilter: Prisma.TeacherAssignmentWhereInput = {
      isActive: true,
      ...(query.classId === undefined ? {} : { classId: query.classId }),
      ...(query.sectionId === undefined ? {} : { sectionId: query.sectionId }),
      ...(query.subjectId === undefined ? {} : { subjectId: query.subjectId }),
    };
    if (
      query.classId !== undefined ||
      query.sectionId !== undefined ||
      query.subjectId !== undefined
    ) {
      and.push({ assignments: { some: assignmentFilter } });
    }
    if (query.joinedFrom !== undefined) {
      and.push({
        joinedOn: { gte: new Date(`${query.joinedFrom}T00:00:00.000Z`) },
      });
    }
    if (query.joinedTo !== undefined) {
      and.push({
        joinedOn: { lte: new Date(`${query.joinedTo}T00:00:00.000Z`) },
      });
    }
    if (escaped !== undefined) {
      and.push({
        OR: [
          { fullName: { contains: escaped, mode: "insensitive" } },
          { employeeCode: { contains: escaped, mode: "insensitive" } },
          { email: { contains: escaped, mode: "insensitive" } },
          { phone: { contains: escaped, mode: "insensitive" } },
        ],
      });
    }

    const where: Prisma.TeacherWhereInput = { AND: and };
    const args = paginationArgs(query);
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.teacher.count({ where }),
        tx.teacher.findMany({
          where,
          include: TEACHER_INCLUDE,
          orderBy: teacherOrderBy(query.sortBy, query.sortOrder),
          skip: args.skip,
          take: args.take,
        }),
      ]);
      return { rows, total };
    });
  }

  findTeacher(ctx: TenantCtx, id: string): Promise<TeacherRow | null> {
    return this.db
      .forTenant(ctx)
      .teacher.findUnique({ where: { id }, include: TEACHER_INCLUDE });
  }

  createTeacher(
    ctx: TenantCtx,
    data: Prisma.TeacherUncheckedCreateInput,
  ): Promise<TeacherRow> {
    return this.db
      .forTenant(ctx)
      .teacher.create({ data, include: TEACHER_INCLUDE });
  }

  async updateTeacher(
    ctx: TenantCtx,
    id: string,
    version: number,
    data: Prisma.TeacherUpdateInput,
  ): Promise<"ok" | "not_found" | "conflict"> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const existing = await tx.teacher.findUnique({ where: { id } });
      if (existing === null || existing.deletedAt !== null) return "not_found";
      if (existing.version !== version) return "conflict";
      await tx.teacher.update({
        where: { id },
        data: { ...data, version: { increment: 1 } },
      });
      return "ok";
    });
  }

  /**
   * Deactivate/reactivate a teacher (P8-05). Deactivation also closes every
   * active assignment so access ends while the history rows stay (AppFlow
   * §5.3 / Business Spec §7.3 "Teacher Management").
   */
  async setStatus(
    ctx: TenantCtx,
    id: string,
    status: "active" | "inactive",
  ): Promise<TeacherRow | null> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const existing = await tx.teacher.findUnique({ where: { id } });
      if (existing === null || existing.deletedAt !== null) return null;
      if (status === "inactive") {
        await tx.teacherAssignment.updateMany({
          where: { teacherId: id, isActive: true },
          data: { isActive: false },
        });
      }
      return tx.teacher.update({
        where: { id },
        data: { status, version: { increment: 1 } },
        include: TEACHER_INCLUDE,
      });
    });
  }

  findMembership(
    ctx: TenantCtx,
    schoolId: string,
    userId: string,
  ): Promise<{ id: string; status: string } | null> {
    return this.db.forTenant(ctx).schoolMembership.findUnique({
      where: { schoolId_userId: { schoolId, userId } },
      select: { id: true, status: true },
    });
  }

  // -------------------------------------------------------------------------
  // Assignments
  // -------------------------------------------------------------------------

  listAssignments(ctx: TenantCtx, teacherId: string): Promise<AssignmentRow[]> {
    return this.db.forTenant(ctx).teacherAssignment.findMany({
      where: { teacherId },
      include: ASSIGNMENT_INCLUDE,
      orderBy: [{ isActive: "desc" }, { createdAt: "asc" }],
    });
  }

  createAssignment(
    ctx: TenantCtx,
    data: Prisma.TeacherAssignmentUncheckedCreateInput,
  ): Promise<AssignmentRow> {
    return this.db
      .forTenant(ctx)
      .teacherAssignment.create({ data, include: ASSIGNMENT_INCLUDE });
  }

  async removeAssignment(
    ctx: TenantCtx,
    teacherId: string,
    assignmentId: string,
  ): Promise<boolean> {
    const result = await this.db.forTenant(ctx).teacherAssignment.deleteMany({
      where: { id: assignmentId, teacherId },
    });
    return result.count === 1;
  }

  findAssignment(
    ctx: TenantCtx,
    assignmentId: string,
  ): Promise<{ id: string } | null> {
    return this.db.forTenant(ctx).teacherAssignment.findUnique({
      where: { id: assignmentId },
      select: { id: true },
    });
  }

  // -------------------------------------------------------------------------
  // Lookups (validation) + photo
  // -------------------------------------------------------------------------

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

  findSubject(ctx: TenantCtx, id: string): Promise<{ id: string } | null> {
    return this.db
      .forTenant(ctx)
      .subject.findUnique({ where: { id }, select: { id: true } });
  }

  findFileForPhoto(
    ctx: TenantCtx,
    fileId: string,
  ): Promise<{ id: string; mimeType: string; status: string } | null> {
    return this.db.forTenant(ctx).fileAsset.findUnique({
      where: { id: fileId },
      select: { id: true, mimeType: true, status: true },
    });
  }

  async setPhoto(
    ctx: TenantCtx,
    id: string,
    fileId: string,
  ): Promise<TeacherRow | null> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const teacher = await tx.teacher.findUnique({ where: { id } });
      if (teacher === null || teacher.deletedAt !== null) return null;
      return tx.teacher.update({
        where: { id },
        data: { photoFileId: fileId, version: { increment: 1 } },
        include: TEACHER_INCLUDE,
      });
    });
  }
}
