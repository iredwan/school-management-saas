import { Inject, Injectable } from "@nestjs/common";
import type {
  DuplicateSuspectQuery,
  NewGuardianInput,
  StudentEnrollmentInput,
  StudentListQuery,
  UpdateGuardianInput,
} from "@sms/contracts";
import {
  escapeLike,
  paginationArgs,
} from "../../common/pagination/pagination.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import { nextNumber } from "../../database/tenant-raw.js";
import type { Prisma } from "../../generated/prisma/client.js";

/**
 * A teacher assignment scope used to restrict the student list/detail for the
 * teacher role (US-022: teachers only see what they teach). `sectionId: null`
 * means the assignment covers the whole class.
 */
export interface AssignmentScope {
  readonly academicYearId: string;
  readonly classId: string;
  readonly sectionId: string | null;
}

const CURRENT_ENROLLMENT_INCLUDE = {
  where: { status: "active" as const },
  include: {
    academicYear: { select: { name: true } },
    class: { select: { name: true } },
    section: { select: { name: true } },
  },
  orderBy: { createdAt: "desc" as const },
  take: 1,
};

export const STUDENT_DETAIL_INCLUDE = {
  guardians: {
    include: { guardian: true },
    orderBy: { isPrimary: "desc" as const },
  },
  enrollments: CURRENT_ENROLLMENT_INCLUDE,
} as const;

export const STUDENT_LIST_INCLUDE = {
  guardians: {
    include: { guardian: true },
    orderBy: { isPrimary: "desc" as const },
    take: 1,
  },
  enrollments: CURRENT_ENROLLMENT_INCLUDE,
} as const;

export type StudentDetailRow = Prisma.StudentGetPayload<{
  include: typeof STUDENT_DETAIL_INCLUDE;
}>;

export type StudentListRow = Prisma.StudentGetPayload<{
  include: typeof STUDENT_LIST_INCLUDE;
}>;

export type EnrollmentRow = Prisma.StudentEnrollmentGetPayload<{
  include: {
    academicYear: { select: { name: true } };
    class: { select: { name: true } };
    section: { select: { name: true } };
  };
}>;

type SortOrder = "asc" | "desc";

function scopeClauses(
  scopes: readonly AssignmentScope[],
): Prisma.StudentEnrollmentWhereInput[] {
  return scopes.map((scope) => ({
    status: "active" as const,
    academicYearId: scope.academicYearId,
    classId: scope.classId,
    ...(scope.sectionId === null ? {} : { sectionId: scope.sectionId }),
  }));
}

function studentOrderBy(
  sortBy: string | undefined,
  sortOrder: SortOrder,
): Prisma.StudentOrderByWithRelationInput[] {
  const field =
    sortBy === "studentCode" ||
    sortBy === "admittedOn" ||
    sortBy === "createdAt"
      ? sortBy
      : "fullName";
  return [{ [field]: sortOrder }, { id: sortOrder }];
}

/**
 * Repository for students, guardians and enrollments (P8-03/P8-04,
 * 05_Schema §3.4). Every statement runs through the tenant-scoped Prisma
 * client (RLS) with the school id derived from the session — never from
 * request input (S-03).
 */
@Injectable()
export class StudentsRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  // -------------------------------------------------------------------------
  // Lookups used to validate create/update input (RLS hides other schools)
  // -------------------------------------------------------------------------

  findAcademicYear(
    ctx: TenantCtx,
    id: string,
  ): Promise<{ id: string; name: string } | null> {
    return this.db
      .forTenant(ctx)
      .academicYear.findUnique({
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

  findSection(
    ctx: TenantCtx,
    id: string,
  ): Promise<{ id: string; classId: string; name: string } | null> {
    return this.db.forTenant(ctx).section.findUnique({
      where: { id },
      select: { id: true, classId: true, name: true },
    });
  }

  async findSchoolCodeSettings(
    ctx: TenantCtx,
    schoolId: string,
  ): Promise<{ studentCodeFormat: string; timezone: string }> {
    const [settings, school] = await Promise.all([
      this.db.forTenant(ctx).schoolSetting.findUnique({
        where: { schoolId },
        select: { studentCodeFormat: true },
      }),
      this.db.forTenant(ctx).school.findUnique({
        where: { id: schoolId },
        select: { timezone: true },
      }),
    ]);
    return {
      studentCodeFormat: settings?.studentCodeFormat ?? "YYYY-NNNN",
      timezone: school?.timezone ?? "Asia/Dhaka",
    };
  }

  // -------------------------------------------------------------------------
  // Teacher scope (P8-03: assignments gate what a teacher may see)
  // -------------------------------------------------------------------------

  /**
   * Active assignment scopes of the teacher profile linked to one login
   * account. An empty array means "no teacher profile or no assignments" —
   * such a teacher sees no students at all (US-022).
   */
  async listTeacherScopes(
    ctx: TenantCtx,
    userId: string,
  ): Promise<AssignmentScope[]> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const teacher = await tx.teacher.findFirst({
        where: { userId, deletedAt: null },
        select: { id: true },
      });
      if (teacher === null) return [];
      const assignments = await tx.teacherAssignment.findMany({
        where: { teacherId: teacher.id, isActive: true },
        select: { academicYearId: true, classId: true, sectionId: true },
      });
      return assignments;
    });
  }

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  async listStudents(
    ctx: TenantCtx,
    schoolId: string,
    query: StudentListQuery,
    scopes: readonly AssignmentScope[] | null,
  ): Promise<{ rows: StudentListRow[]; total: number }> {
    if (scopes !== null && scopes.length === 0) return { rows: [], total: 0 };
    const escaped =
      query.search === undefined ? undefined : escapeLike(query.search);
    const and: Prisma.StudentWhereInput[] = [{ schoolId, deletedAt: null }];
    if (query.status !== undefined) and.push({ status: query.status });

    const enrollmentAnd: Prisma.StudentEnrollmentWhereInput[] = [];
    if (query.academicYearId !== undefined) {
      enrollmentAnd.push({ academicYearId: query.academicYearId });
    }
    if (query.classId !== undefined) {
      enrollmentAnd.push({ classId: query.classId });
    }
    if (query.sectionId !== undefined) {
      enrollmentAnd.push({ sectionId: query.sectionId });
    }
    if (scopes !== null) enrollmentAnd.push({ OR: scopeClauses(scopes) });
    if (enrollmentAnd.length > 0) {
      and.push({ enrollments: { some: { AND: enrollmentAnd } } });
    }

    if (escaped !== undefined) {
      and.push({
        OR: [
          { fullName: { contains: escaped, mode: "insensitive" } },
          { studentCode: { contains: escaped, mode: "insensitive" } },
          {
            guardians: {
              some: {
                guardian: { phone: { contains: escaped, mode: "insensitive" } },
              },
            },
          },
          {
            guardians: {
              some: {
                guardian: {
                  fullName: { contains: escaped, mode: "insensitive" },
                },
              },
            },
          },
        ],
      });
    }

    const where: Prisma.StudentWhereInput = { AND: and };
    const args = paginationArgs(query);
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.student.count({ where }),
        tx.student.findMany({
          where,
          include: STUDENT_LIST_INCLUDE,
          orderBy: studentOrderBy(query.sortBy, query.sortOrder),
          skip: args.skip,
          take: args.take,
        }),
      ]);
      return { rows, total };
    });
  }

  findStudent(ctx: TenantCtx, id: string): Promise<StudentDetailRow | null> {
    return this.db
      .forTenant(ctx)
      .student.findUnique({ where: { id }, include: STUDENT_DETAIL_INCLUDE });
  }

  /** True when the student has an active enrollment inside one of the scopes. */
  async isStudentInScope(
    ctx: TenantCtx,
    studentId: string,
    scopes: readonly AssignmentScope[],
  ): Promise<boolean> {
    if (scopes.length === 0) return false;
    const count = await this.db.forTenant(ctx).studentEnrollment.count({
      where: {
        studentId,
        status: "active",
        OR: scopeClauses(scopes),
      },
    });
    return count > 0;
  }

  listEnrollments(ctx: TenantCtx, studentId: string): Promise<EnrollmentRow[]> {
    return this.db.forTenant(ctx).studentEnrollment.findMany({
      where: { studentId },
      include: {
        academicYear: { select: { name: true } },
        class: { select: { name: true } },
        section: { select: { name: true } },
      },
      orderBy: [{ createdAt: "desc" }],
    });
  }

  findDuplicateSuspects(
    ctx: TenantCtx,
    schoolId: string,
    query: DuplicateSuspectQuery,
  ): Promise<StudentListRow[]> {
    const clauses: Prisma.StudentWhereInput[] = [];
    if (query.dateOfBirth !== undefined) {
      clauses.push({
        dateOfBirth: new Date(`${query.dateOfBirth}T00:00:00.000Z`),
        fullName: { equals: query.fullName, mode: "insensitive" },
      });
    }
    if (query.guardianPhone !== undefined) {
      clauses.push({
        guardians: {
          some: { guardian: { phone: query.guardianPhone } },
        },
      });
    }
    return this.db.forTenant(ctx).student.findMany({
      where: {
        schoolId,
        deletedAt: null,
        OR: clauses,
      },
      include: STUDENT_LIST_INCLUDE,
      orderBy: [{ createdAt: "desc" }],
      take: 10,
    });
  }

  // -------------------------------------------------------------------------
  // Writes
  // -------------------------------------------------------------------------

  /**
   * Creates the student with its guardians and optional first enrollment in
   * ONE transaction (P8-03). The student code comes from the manual override
   * or from `app.next_number()` inside the same transaction (P8-02).
   */
  async createStudent(
    ctx: TenantCtx,
    schoolId: string,
    input: {
      readonly fields: {
        readonly fullName: string;
        readonly dateOfBirth?: Date;
        readonly gender?: "male" | "female" | "other" | "unspecified";
        readonly phone?: string;
        readonly address?: string;
        readonly admittedOn?: Date;
      };
      readonly manualCode?: string;
      readonly formatCode: (sequence: number) => string;
      readonly codeScope: string;
      readonly guardians: readonly NewGuardianInput[];
      readonly enrollment?: StudentEnrollmentInput;
    },
  ): Promise<StudentDetailRow> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const studentCode =
        input.manualCode ??
        input.formatCode(
          await nextNumber(tx, schoolId, "student_code", input.codeScope),
        );
      const student = await tx.student.create({
        data: {
          schoolId,
          studentCode,
          fullName: input.fields.fullName,
          ...(input.fields.dateOfBirth === undefined
            ? {}
            : { dateOfBirth: input.fields.dateOfBirth }),
          ...(input.fields.gender === undefined
            ? {}
            : { gender: input.fields.gender }),
          ...(input.fields.phone === undefined
            ? {}
            : { phone: input.fields.phone }),
          ...(input.fields.address === undefined
            ? {}
            : { address: input.fields.address }),
          ...(input.fields.admittedOn === undefined
            ? {}
            : { admittedOn: input.fields.admittedOn }),
        },
      });

      const guardians = input.guardians;
      const hasPrimary = guardians.some(
        (guardian) => guardian.isPrimary === true,
      );
      for (const [index, entry] of guardians.entries()) {
        const guardian = await tx.guardian.create({
          data: {
            schoolId,
            fullName: entry.fullName,
            ...(entry.phone === undefined ? {} : { phone: entry.phone }),
            ...(entry.email === undefined ? {} : { email: entry.email }),
            ...(entry.address === undefined ? {} : { address: entry.address }),
          },
        });
        await tx.studentGuardian.create({
          data: {
            schoolId,
            studentId: student.id,
            guardianId: guardian.id,
            relation: entry.relation,
            isPrimary: entry.isPrimary === true || (!hasPrimary && index === 0),
          },
        });
      }

      const enrollment = input.enrollment;
      if (enrollment !== undefined) {
        await tx.studentEnrollment.create({
          data: {
            schoolId,
            studentId: student.id,
            academicYearId: enrollment.academicYearId,
            classId: enrollment.classId,
            ...(enrollment.sectionId === undefined
              ? {}
              : { sectionId: enrollment.sectionId }),
            ...(enrollment.rollNo === undefined
              ? {}
              : { rollNo: enrollment.rollNo }),
            status: "active",
            ...(enrollment.startedOn === undefined
              ? {}
              : {
                  startedOn: new Date(`${enrollment.startedOn}T00:00:00.000Z`),
                }),
          },
        });
      }

      const created = await tx.student.findUnique({
        where: { id: student.id },
        include: STUDENT_DETAIL_INCLUDE,
      });
      if (created === null) {
        throw new Error("created student not readable inside its transaction");
      }
      return created;
    });
  }

  /**
   * Optimistic update (05_Schema `students.version`). Returns the outcome so
   * the service can map a stale version to 409 and a missing row to 404.
   */
  async updateStudent(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
    version: number,
    changes: Prisma.StudentUpdateInput,
    guardians: readonly UpdateGuardianInput[] | undefined,
  ): Promise<"ok" | "not_found" | "conflict"> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const existing = await tx.student.findUnique({ where: { id } });
      if (existing === null || existing.deletedAt !== null) return "not_found";
      if (existing.version !== version) return "conflict";
      await tx.student.update({
        where: { id },
        data: { ...changes, version: { increment: 1 } },
      });

      if (guardians !== undefined) {
        await tx.studentGuardian.deleteMany({ where: { studentId: id } });
        const hasPrimary = guardians.some(
          (guardian) => guardian.isPrimary === true,
        );
        for (const [index, entry] of guardians.entries()) {
          let guardianId = entry.guardianId;
          if (guardianId === undefined) {
            if (entry.fullName === undefined) continue;
            const created = await tx.guardian.create({
              data: {
                schoolId,
                fullName: entry.fullName,
                ...(entry.phone === undefined || entry.phone === null
                  ? {}
                  : { phone: entry.phone }),
                ...(entry.email === undefined || entry.email === null
                  ? {}
                  : { email: entry.email }),
                ...(entry.address === undefined || entry.address === null
                  ? {}
                  : { address: entry.address }),
              },
            });
            guardianId = created.id;
          } else {
            const existingGuardian = await tx.guardian.findUnique({
              where: { id: guardianId },
            });
            if (existingGuardian === null) continue;
            await tx.guardian.update({
              where: { id: guardianId },
              data: {
                ...(entry.fullName === undefined
                  ? {}
                  : { fullName: entry.fullName }),
                ...(entry.phone === undefined ? {} : { phone: entry.phone }),
                ...(entry.email === undefined ? {} : { email: entry.email }),
                ...(entry.address === undefined
                  ? {}
                  : { address: entry.address }),
              },
            });
          }
          await tx.studentGuardian.create({
            data: {
              schoolId,
              studentId: id,
              guardianId,
              relation: entry.relation,
              isPrimary:
                entry.isPrimary === true || (!hasPrimary && index === 0),
            },
          });
        }
      }
      return "ok";
    });
  }

  /** Deactivate / reactivate (status only — history is never touched). */
  async setStudentStatus(
    ctx: TenantCtx,
    id: string,
    status: "active" | "inactive",
  ): Promise<StudentDetailRow | null> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const existing = await tx.student.findUnique({ where: { id } });
      if (existing === null || existing.deletedAt !== null) return null;
      return tx.student.update({
        where: { id },
        data: { status, version: { increment: 1 } },
        include: STUDENT_DETAIL_INCLUDE,
      });
    });
  }

  /** Links an uploaded, ready image file as the student's photo (P8-04). */
  async setPhoto(
    ctx: TenantCtx,
    id: string,
    fileId: string,
  ): Promise<StudentDetailRow | null> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      const student = await tx.student.findUnique({ where: { id } });
      if (student === null || student.deletedAt !== null) return null;
      // The composite FK (school_id, photo_file_id) → file_assets makes a
      // cross-school link impossible; RLS already hides foreign files so the
      // file lookup below answers null for another tenant's id (P8-04).
      const file = await tx.fileAsset.findUnique({ where: { id: fileId } });
      if (file === null || file.deletedAt !== null) return null;
      return tx.student.update({
        where: { id },
        data: { photoFileId: fileId, version: { increment: 1 } },
        include: STUDENT_DETAIL_INCLUDE,
      });
    });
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
}
