import type { Prisma, role_key } from "../../generated/prisma/client.js";
import type { PrismaService } from "../prisma.service.js";
import { setTenantContext } from "../tenant-raw.js";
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
}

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
  };

  // P7: the §9 academic structure per tenant — current academic year,
  // 3 classes x 2 sections, subjects. Idempotent by the natural unique keys.
  const ensureAcademics = async (
    tx: Prisma.TransactionClient,
    schoolId: string,
    academic: SeedAcademicStructure,
  ): Promise<void> => {
    const year = await tx.academicYear.findUnique({
      where: {
        schoolId_name: { schoolId, name: academic.academicYear.name },
      },
    });
    if (!year) {
      await tx.academicYear.create({
        data: {
          schoolId,
          name: academic.academicYear.name,
          startsOn: new Date(`${academic.academicYear.startsOn}T00:00:00Z`),
          endsOn: new Date(`${academic.academicYear.endsOn}T00:00:00Z`),
          status: "active",
          isCurrent: true,
        },
      });
      counts.academicYearsCreated += 1;
    }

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
          await tx.section.create({
            data: {
              schoolId,
              classId: classRow.id,
              name: section.name,
              capacity: section.capacity,
            },
          });
          counts.sectionsCreated += 1;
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
    for (const membership of school.memberships) {
      const userId = await ensureUser(membership.user);
      members.push({ role: membership.role, userId });
      if (membership.role === "school_admin" && adminId === undefined) {
        adminId = userId;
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
          await tx.schoolSetting.create({ data: { schoolId: created.id } });
          counts.settingsCreated += 1;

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

          await ensureAcademics(tx, created.id, school.academic);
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
          await tx.schoolSetting.create({ data: { schoolId: existing.id } });
          counts.settingsCreated += 1;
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
        await ensureAcademics(tx, existing.id, school.academic);
      },
    );
  }

  return counts;
}
