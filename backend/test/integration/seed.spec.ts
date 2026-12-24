import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PrismaService,
  buildPrismaClientOptions,
} from "../../src/database/prisma.service.js";
import {
  SEED_DATA,
  type SeedDataset,
  type SeedUser,
} from "../../src/database/seed/seed-data.js";
import {
  seedDatabase,
  type SeedSummary,
} from "../../src/database/seed/seed.js";

// P1-10 integration tests: the seed runs as the runtime role sms_app against
// real PostgreSQL with forced RLS (05_Schema §9). Requires one connection to
// the SAME migrated throwaway database:
//   SMS_APP_DATABASE_URL -> sms_app
// The dataset is suffixed per run so the suite is repeatable on a database
// that also carries the default seed rows.

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../../../.env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!appUrl) {
  throw new Error(
    "SMS_APP_DATABASE_URL must be set for the seed integration tests (sms_app on a migrated throwaway database)",
  );
}

const runId = randomUUID().replace(/-/g, "").slice(0, 8);

function datasetForRun(suffix: string): SeedDataset {
  const suffixEmail = (email: string): string =>
    email.replace("@", `.${suffix}@`);
  const mapUser = (user: SeedUser): SeedUser => ({
    ...user,
    email: suffixEmail(user.email),
  });
  return {
    superAdmin: mapUser(SEED_DATA.superAdmin),
    schools: SEED_DATA.schools.map((school) => ({
      ...school,
      slug: `${school.slug}-${suffix}`,
      memberships: school.memberships.map((membership) => ({
        ...membership,
        user: mapUser(membership.user),
      })),
    })),
  };
}

const dataset = datasetForRun(runId);
let service: PrismaService;
let first: SeedSummary;
let second: SeedSummary;

const emptySummary: SeedSummary = {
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

beforeAll(async () => {
  service = new PrismaService(
    buildPrismaClientOptions({ DATABASE_URL: appUrl }),
  );
  first = await seedDatabase(service, dataset);
  second = await seedDatabase(service, dataset);
});

afterAll(async () => {
  await service.$disconnect();
});

describe("P1-10: seedDatabase (sms_app with forced RLS)", () => {
  it("creates the Super Admin, two tenants, settings and memberships on first run", () => {
    expect(first).toEqual({
      usersCreated: 7, // 1 super admin + 2 schools x 3 members
      schoolsCreated: 2,
      settingsCreated: 2,
      membershipsCreated: 6,
      // P7: per school one current academic year, 3 classes x 2 sections, 3 subjects.
      academicYearsCreated: 2,
      classesCreated: 6,
      sectionsCreated: 12,
      subjectsCreated: 6,
      // P8: 30 students + guardians + enrollments per school, one teacher
      // profile linked to the seeded teacher login and one assignment.
      studentsCreated: 60,
      guardiansCreated: 60,
      enrollmentsCreated: 60,
      teachersCreated: 2,
      teacherAssignmentsCreated: 2,
      // P10: one sample invoice and one sample payment per school.
      invoicesCreated: 2,
      paymentsCreated: 2,
      // P11-01: default grading scale per school (P3-07 deferral resolved).
      gradingScalesCreated: 2,
    });
  });

  it("is idempotent: the second run creates nothing", () => {
    expect(second).toEqual(emptySummary);
  });

  it("creates the Super Admin with the platform role and a verified email", async () => {
    const superAdmin = await service.user.findUnique({
      where: { email: dataset.superAdmin.email },
    });
    expect(superAdmin).not.toBeNull();
    expect(superAdmin?.platformRole).toBe("super_admin");
    expect(superAdmin?.status).toBe("active");
    expect(superAdmin?.emailVerifiedAt).not.toBeNull();
  });

  it("creates both schools as active with settings and three active members each", async () => {
    const platform = service.forTenant({ platformMode: true });
    for (const school of dataset.schools) {
      const row = await platform.school.findUnique({
        where: { slug: school.slug },
      });
      expect(row).not.toBeNull();
      expect(row?.status).toBe("active");

      const ctx = { schoolId: row?.id ?? "", userId: "" };
      const settings = await service.forTenant(ctx).schoolSetting.findMany();
      expect(settings).toHaveLength(1);
      expect(settings[0]?.schoolId).toBe(row?.id);

      const memberships = await service
        .forTenant(ctx)
        .schoolMembership.findMany();
      expect(memberships).toHaveLength(3);
      expect(memberships.map((membership) => membership.role).sort()).toEqual([
        "accountant",
        "school_admin",
        "teacher",
      ]);
      expect(
        memberships.every(
          (membership) =>
            membership.status === "active" && membership.schoolId === row?.id,
        ),
      ).toBe(true);
    }
  });

  it("seeds the academic structure per school (current year, 3 classes x 2 sections, subjects)", async () => {
    const platform = service.forTenant({ platformMode: true });
    for (const school of dataset.schools) {
      const row = await platform.school.findUnique({
        where: { slug: school.slug },
      });
      const ctx = { schoolId: row?.id ?? "", userId: "" };
      const years = await service.forTenant(ctx).academicYear.findMany();
      expect(years).toHaveLength(1);
      expect(years[0]?.isCurrent).toBe(true);
      expect(years[0]?.status).toBe("active");

      const classes = await service.forTenant(ctx).class.findMany({
        orderBy: { sortOrder: "asc" },
      });
      expect(classes.map((classRow) => classRow.code)).toEqual([
        "C6",
        "C7",
        "C8",
      ]);
      const sections = await service.forTenant(ctx).section.findMany();
      expect(sections).toHaveLength(6);
      const subjects = await service.forTenant(ctx).subject.findMany();
      expect(subjects.map((subject) => subject.code).sort()).toEqual([
        "BAN",
        "ENG",
        "MATH",
      ]);
    }
  });

  it("leaves rows untouched on a re-run (no updated_at bump)", async () => {
    const platform = service.forTenant({ platformMode: true });
    const slugs = dataset.schools.map((school) => school.slug);
    const before = await Promise.all(
      slugs.map(async (slug) => {
        const row = await platform.school.findUnique({ where: { slug } });
        expect(row?.updatedAt).toBeInstanceOf(Date);
        return row?.updatedAt;
      }),
    );

    const again = await seedDatabase(service, dataset);
    expect(again).toEqual(emptySummary);

    const after = await Promise.all(
      slugs.map(async (slug) => {
        const row = await platform.school.findUnique({ where: { slug } });
        return row?.updatedAt;
      }),
    );
    expect(after).toEqual(before);
  });

  it("keeps tenants isolated: school A context sees only A, no context sees nothing", async () => {
    const platform = service.forTenant({ platformMode: true });
    const schoolA = await platform.school.findUnique({
      where: { slug: dataset.schools[0]?.slug ?? "" },
    });
    const schoolB = await platform.school.findUnique({
      where: { slug: dataset.schools[1]?.slug ?? "" },
    });
    expect(schoolA?.id).toBeTruthy();
    expect(schoolB?.id).toBeTruthy();
    expect(schoolA?.id).not.toBe(schoolB?.id);

    const adminA = await service.user.findUnique({
      where: { email: dataset.schools[0]?.memberships[0]?.user.email ?? "" },
    });
    const ctxA = { schoolId: schoolA?.id ?? "", userId: adminA?.id ?? "" };

    const visibleSchools = await service.forTenant(ctxA).school.findMany();
    expect(visibleSchools.map((school) => school.id)).toEqual([schoolA?.id]);

    const visibleSettings = await service
      .forTenant(ctxA)
      .schoolSetting.findMany();
    expect(visibleSettings.map((settings) => settings.schoolId)).toEqual([
      schoolA?.id,
    ]);

    const visibleMemberships = await service
      .forTenant(ctxA)
      .schoolMembership.findMany();
    expect(
      visibleMemberships.every(
        (membership) => membership.schoolId === schoolA?.id,
      ),
    ).toBe(true);
    expect(visibleMemberships).toHaveLength(3);

    // Fail-closed: no context -> no rows in tenant tables.
    const noContext = service.forTenant({});
    expect(await noContext.school.findMany()).toEqual([]);
    expect(await noContext.schoolSetting.findMany()).toEqual([]);
    expect(await noContext.schoolMembership.findMany()).toEqual([]);
    expect(await noContext.academicYear.findMany()).toEqual([]);
    expect(await noContext.class.findMany()).toEqual([]);
    expect(await noContext.section.findMany()).toEqual([]);
    expect(await noContext.subject.findMany()).toEqual([]);
  });
});
