import type { Prisma, role_key } from "../../generated/prisma/client.js";
import type { PrismaService } from "../prisma.service.js";
import { setTenantContext } from "../tenant-raw.js";
import { createDefaultGradingScale } from "../../modules/exams/default-grading-scale.js";
import {
  SEED_DATA,
  type SeedAcademicStructure,
  type SeedDataset,
  type SeedUser,
} from "./seed-data.js";

/**
 * Seed script logic (P1-10, 05_Schema.md §9). Dev/test only: the CLI entry
 * (`seed/main.ts`) refuses to run with NODE_ENV=production.
 *
 * Runs as the runtime role (sms_app) through PrismaService, so every tenant
 * write goes through the RLS policies (the same path the application uses):
 *  - `users` is a global table (no RLS);
 *  - a new school is created with context { userId: school admin } because the
 *    `schools` INSERT policy requires `created_by = app.current_user_id()`;
 *  - settings and memberships are then created in the same transaction with
 *    context { schoolId, userId } (setTenantContext switches the
 *    transaction-local school id after the row exists).
 *
 * Idempotent: existing rows are looked up first and left untouched, so a
 * second run creates nothing and changes nothing (verified by the integration
 * suite and the `updated_at` check).
 */

export interface SeedSummary {
  readonly usersCreated: number;
  readonly schoolsCreated: number;
  readonly settingsCreated: number;
  readonly membershipsCreated: number;
  readonly academicYearsCreated: number;
  readonly classesCreated: number;
  readonly sectionsCreated: number;
  readonly subjectsCreated: number;
  readonly studentsCreated: number;
  readonly guardiansCreated: number;
  readonly enrollmentsCreated: number;
  readonly teachersCreated: number;
  readonly teacherAssignmentsCreated: number;
  readonly invoicesCreated: number;
  readonly paymentsCreated: number;
  readonly gradingScalesCreated: number;
}

/** 05_Schema §9: 30 deterministic students per tenant. */
export const SEED_STUDENT_COUNT = 30;

/** Refuses production (05_Schema §9, TRD §9). */
export function assertSeedAllowed(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV === "production") {
    throw new Error(
      "db:seed refuses to run when NODE_ENV=production (dev/test only — 05_Schema.md §9)",
    );
  }
}

interface ResolvedMember {
  readonly role: role_key;
  readonly userId: string;
}

export async function seedDatabase(
  service: PrismaService,
  dataset: SeedDataset = SEED_DATA,
): Promise<SeedSummary> {
  const counts = {
    usersCreated: 0,
    schoolsCreated: 0,
    settingsCreated: 0,
    membershipsCreated: 0,
    academicYearsCreated: 0,
    classesCreated: 0,
    sectionsCreated: 0,
    subjectsCreated: 0,
    studentsCreated: 0,
    guardiansCreated: 0,
    enrollmentsCreated: 0,
    teachersCreated: 0,
    teacherAssignmentsCreated: 0,
    invoicesCreated: 0,
    paymentsCreated: 0,
    gradingScalesCreated: 0,
  };

  // P7: the §9 academic structure per tenant — current academic year,
  // 3 classes x 2 sections, subjects. Idempotent by the natural unique keys.
  interface SeededStructure {
    readonly yearId: string;
    readonly classId: string;
    readonly sectionId: string;
  }

  const ensureAcademics = async (
    tx: Prisma.TransactionClient,
    schoolId: string,
    academic: SeedAcademicStructure,
  ): Promise<SeededStructure> => {
    const year = await tx.academicYear.findUnique({
      where: {
        schoolId_name: { schoolId, name: academic.academicYear.name },
      },
    });
    const createdYear = year
      ? year
      : await tx.academicYear.create({
          data: {
            schoolId,
            name: academic.academicYear.name,
            startsOn: new Date(`${academic.academicYear.startsOn}T00:00:00Z`),
            endsOn: new Date(`${academic.academicYear.endsOn}T00:00:00Z`),
            status: "active",
            isCurrent: true,
          },
        });
    if (!year) counts.academicYearsCreated += 1;

    let firstClassId = "";
    let firstSectionId = "";

    for (const seedClass of academic.classes) {
      const existingClass = await tx.class.findUnique({
        where: { schoolId_code: { schoolId, code: seedClass.code } },
      });
      const classRow =
        existingClass ??
        (await tx.class.create({
          data: {
            schoolId,
            name: seedClass.name,
            code: seedClass.code,
            sortOrder: seedClass.sortOrder,
          },
        }));
      if (!existingClass) counts.classesCreated += 1;
      if (firstClassId === "") firstClassId = classRow.id;

      for (const section of seedClass.sections) {
        const existingSection = await tx.section.findUnique({
          where: {
            schoolId_classId_name: {
              schoolId,
              classId: classRow.id,
              name: section.name,
            },
          },
        });
        if (!existingSection) {
          const createdSection = await tx.section.create({
            data: {
              schoolId,
              classId: classRow.id,
              name: section.name,
              capacity: section.capacity,
            },
          });
          counts.sectionsCreated += 1;
          if (firstSectionId === "") firstSectionId = createdSection.id;
        } else if (classRow.id === firstClassId && firstSectionId === "") {
          firstSectionId = existingSection.id;
        }
      }
    }

    for (const subject of academic.subjects) {
      const existingSubject = await tx.subject.findUnique({
        where: { schoolId_code: { schoolId, code: subject.code } },
      });
      if (!existingSubject) {
        await tx.subject.create({
          data: { schoolId, name: subject.name, code: subject.code },
        });
        counts.subjectsCreated += 1;
      }
    }

    return {
      yearId: createdYear.id,
      classId: firstClassId,
      sectionId: firstSectionId,
    };
  };

  // P8 seed (05_Schema §9): 30 students per tenant with a primary guardian
  // and an active enrollment in the current year, plus one teacher profile
  // linked to the seeded teacher login and one class-teacher assignment.
  const ensurePeople = async (
    tx: Prisma.TransactionClient,
    schoolId: string,
    structure: SeededStructure,
    teacherUserId: string | undefined,
  ): Promise<void> => {
    const year = await tx.academicYear.findUnique({
      where: { id: structure.yearId },
    });
    const yearName = year?.name ?? "2026";
    for (let index = 1; index <= SEED_STUDENT_COUNT; index += 1) {
      const code = `${yearName}-${String(index).padStart(4, "0")}`;
      const existing = await tx.student.findUnique({
        where: { schoolId_studentCode: { schoolId, studentCode: code } },
      });
      if (existing) continue;
      const student = await tx.student.create({
        data: {
          schoolId,
          studentCode: code,
          fullName: `Seed Student ${String(index).padStart(2, "0")}`,
          dateOfBirth: new Date(
            `2014-01-${String(((index - 1) % 28) + 1).padStart(2, "0")}T00:00:00Z`,
          ),
          gender: index % 2 === 0 ? "female" : "male",
          admittedOn: new Date("2026-01-05T00:00:00Z"),
          status: "active",
        },
      });
      counts.studentsCreated += 1;

      const guardian = await tx.guardian.create({
        data: {
          schoolId,
          fullName: `Seed Guardian ${String(index).padStart(2, "0")}`,
          phone: `0170000${String(index).padStart(4, "0")}`,
        },
      });
      counts.guardiansCreated += 1;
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
          academicYearId: structure.yearId,
          classId: structure.classId,
          sectionId: structure.sectionId,
          rollNo: index,
          status: "active",
          startedOn: new Date("2026-01-05T00:00:00Z"),
        },
      });
      counts.enrollmentsCreated += 1;
    }

    if (teacherUserId !== undefined) {
      const existingTeacher = await tx.teacher.findUnique({
        where: {
          schoolId_employeeCode: { schoolId, employeeCode: "EMP-001" },
        },
      });
      const teacher =
        existingTeacher ??
        (await tx.teacher.create({
          data: {
            schoolId,
            employeeCode: "EMP-001",
            fullName: "Seed Teacher",
            email: "teacher@seed.example.test",
            joinedOn: new Date("2025-01-05T00:00:00Z"),
            status: "active",
            userId: teacherUserId,
          },
        }));
      if (!existingTeacher) counts.teachersCreated += 1;

      const existingAssignment = await tx.teacherAssignment.findFirst({
        where: {
          schoolId,
          teacherId: teacher.id,
          academicYearId: structure.yearId,
          classId: structure.classId,
          sectionId: structure.sectionId,
          subjectId: null,
        },
      });
      if (!existingAssignment) {
        await tx.teacherAssignment.create({
          data: {
            schoolId,
            teacherId: teacher.id,
            academicYearId: structure.yearId,
            classId: structure.classId,
            sectionId: structure.sectionId,
            isClassTeacher: true,
          },
        });
        counts.teacherAssignmentsCreated += 1;
      }
    }
  };

  // P10-01 seed (05_Schema §9): sample invoices and a payment per tenant.
  const ensureFees = async (
    tx: Prisma.TransactionClient,
    schoolId: string,
    structure: SeededStructure,
    adminId: string,
  ): Promise<void> => {
    const year = await tx.academicYear.findUnique({
      where: { id: structure.yearId },
    });
    const yearName = year?.name ?? "2026";
    const feeType = await tx.feeType.findUnique({
      where: { schoolId_code: { schoolId, code: "TUITION" } },
    });
    const createdFeeType =
      feeType ??
      (await tx.feeType.create({
        data: { schoolId, name: "Tuition Fee", code: "TUITION" },
      }));
    const existingStructure = await tx.feeStructure.findFirst({
      where: {
        schoolId,
        academicYearId: structure.yearId,
        classId: null,
        feeTypeId: createdFeeType.id,
        frequency: "monthly",
      },
    });
    const feeStructure =
      existingStructure ??
      (await tx.feeStructure.create({
        data: {
          schoolId,
          academicYearId: structure.yearId,
          classId: null,
          feeTypeId: createdFeeType.id,
          amount: "1500.00",
          frequency: "monthly",
          dueDay: 10,
        },
      }));

    const firstStudent = await tx.student.findUnique({
      where: {
        schoolId_studentCode: {
          schoolId,
          studentCode: `${yearName}-0001`,
        },
      },
    });
    if (!firstStudent) return;
    const enrollment = await tx.studentEnrollment.findFirst({
      where: {
        schoolId,
        studentId: firstStudent.id,
        academicYearId: structure.yearId,
        status: "active",
      },
    });
    if (!enrollment) return;

    const invoiceNo = `INV-${yearName}-0001`;
    const existingInvoice = await tx.studentInvoice.findUnique({
      where: { schoolId_invoiceNo: { schoolId, invoiceNo } },
    });
    if (!existingInvoice) {
      await tx.studentInvoice.create({
        data: {
          schoolId,
          invoiceNo,
          studentId: firstStudent.id,
          enrollmentId: enrollment.id,
          academicYearId: structure.yearId,
          feeTypeId: createdFeeType.id,
          feeStructureId: feeStructure.id,
          description: "Monthly tuition",
          amountDue: "1500.00",
          dueDate: new Date("2026-07-10T00:00:00Z"),
          createdById: adminId,
        },
      });
      counts.invoicesCreated += 1;
    }

    const receiptNo = `RCP-${yearName}-0001`;
    const existingPayment = await tx.payment.findUnique({
      where: { schoolId_receiptNo: { schoolId, receiptNo } },
    });
    if (!existingPayment) {
      await tx.payment.create({
        data: {
          schoolId,
          receiptNo,
          studentId: firstStudent.id,
          amount: "500.00",
          method: "cash",
          paidOn: new Date("2026-07-05T00:00:00Z"),
          recordedById: adminId,
        },
      });
      counts.paymentsCreated += 1;
    }
  };

  const ensureUser = async (user: SeedUser): Promise<string> => {
    const existing = await service.user.findUnique({
      where: { email: user.email },
    });
    if (existing) return existing.id;
    const created = await service.user.create({
      data: {
        email: user.email,
        name: user.name,
        locale: user.locale,
        status: "active",
        platformRole: user.platformRole ?? "none",
        emailVerifiedAt: new Date(),
      },
    });
    counts.usersCreated += 1;
    return created.id;
  };

  const superAdminId = await ensureUser(dataset.superAdmin);

  for (const school of dataset.schools) {
    const members: ResolvedMember[] = [];
    let adminId: string | undefined;
    let teacherUserId: string | undefined;
    for (const membership of school.memberships) {
      const userId = await ensureUser(membership.user);
      members.push({ role: membership.role, userId });
      if (membership.role === "school_admin" && adminId === undefined) {
        adminId = userId;
      }
      if (membership.role === "teacher" && teacherUserId === undefined) {
        teacherUserId = userId;
      }
    }
    if (adminId === undefined) {
      throw new Error(
        `seed school "${school.slug}" has no school_admin membership (required for created_by)`,
      );
    }
    const creatorId = adminId;

    // Platform read finds an existing tenant by slug (schools SELECT policy:
    // platform_mode() OR membership). Nothing is written on this path until a
    // row is actually missing.
    const existing = await service
      .forTenant({ platformMode: true, userId: superAdminId })
      .school.findUnique({ where: { slug: school.slug } });

    if (!existing) {
      // `platformMode` only for the school INSERT ... RETURNING: the new row
      // is not yet readable under a plain sign-up context (the real sign-up
      // flow generates the school id in the app and sets it upfront; here the
      // id comes from the DB's uuidv7() default). The INSERT policy still
      // requires created_by = app.current_user_id().
      await service.tenantTransaction(
        { userId: creatorId, platformMode: true },
        async (tx) => {
          const created = await tx.school.create({
            data: {
              name: school.name,
              slug: school.slug,
              status: "active",
              timezone: school.timezone,
              locale: school.locale,
              currency: school.currency,
              createdById: creatorId,
            },
          });
          counts.schoolsCreated += 1;

          // Switch the transaction-local context to the new tenant (platform
          // mode off again) before writing its settings and memberships.
          await setTenantContext(tx, {
            schoolId: created.id,
            userId: creatorId,
          });
          const gradingScaleId = await createDefaultGradingScale(
            tx,
            created.id,
          );
          await tx.schoolSetting.create({
            data: {
              schoolId: created.id,
              defaultGradingScaleId: gradingScaleId,
            },
          });
          counts.settingsCreated += 1;
          counts.gradingScalesCreated += 1;

          for (const member of members) {
            await tx.schoolMembership.create({
              data: {
                schoolId: created.id,
                userId: member.userId,
                role: member.role,
                status: "active",
                invitedById: member.userId === creatorId ? null : creatorId,
              },
            });
            counts.membershipsCreated += 1;
          }

          const structure = await ensureAcademics(
            tx,
            created.id,
            school.academic,
          );
          await ensurePeople(tx, created.id, structure, teacherUserId);
          await ensureFees(tx, created.id, structure, creatorId);
        },
      );
      continue;
    }

    await service.tenantTransaction(
      { schoolId: existing.id, userId: creatorId },
      async (tx) => {
        const setting = await tx.schoolSetting.findUnique({
          where: { schoolId: existing.id },
        });
        if (!setting) {
          const gradingScaleId = await createDefaultGradingScale(
            tx,
            existing.id,
          );
          await tx.schoolSetting.create({
            data: {
              schoolId: existing.id,
              defaultGradingScaleId: gradingScaleId,
            },
          });
          counts.settingsCreated += 1;
          counts.gradingScalesCreated += 1;
        } else if (setting.defaultGradingScaleId === null) {
          const gradingScaleId = await createDefaultGradingScale(
            tx,
            existing.id,
          );
          await tx.schoolSetting.update({
            where: { schoolId: existing.id },
            data: { defaultGradingScaleId: gradingScaleId },
          });
          counts.gradingScalesCreated += 1;
        }
        for (const member of members) {
          const membership = await tx.schoolMembership.findUnique({
            where: {
              schoolId_userId: {
                schoolId: existing.id,
                userId: member.userId,
              },
            },
          });
          if (!membership) {
            await tx.schoolMembership.create({
              data: {
                schoolId: existing.id,
                userId: member.userId,
                role: member.role,
                status: "active",
                invitedById: member.userId === creatorId ? null : creatorId,
              },
            });
            counts.membershipsCreated += 1;
          }
        }
        const structure = await ensureAcademics(
          tx,
          existing.id,
          school.academic,
        );
        await ensurePeople(tx, existing.id, structure, teacherUserId);
        await ensureFees(tx, existing.id, structure, creatorId);
      },
    );
  }

  return counts;
}
