import type { platform_role, role_key } from "../../generated/prisma/client.js";

/**
 * Seed dataset (05_Schema.md §9) — dev/test only, never production.
 *
 * Deterministic identities so `db:seed` is idempotent: a second run finds the
 * same emails/slugs and creates nothing. Emails use the reserved `.test` TLD
 * and contain no real personal data.
 *
 * Scope: one Super Admin, two tenants (A, B) with
 * admin/teacher/accountant members, and the P7 academic structure (current
 * academic year, 3 classes x 2 sections, 3 subjects) per school. The remaining
 * §9 fixtures land with their tables: password credentials (P3-03), students
 * (P8), default grading scale (P11), invoices/payments (P10).
 */
export interface SeedUser {
  readonly email: string;
  readonly name: string;
  readonly locale: "bn" | "en";
  readonly platformRole?: platform_role;
}

export interface SeedMembership {
  readonly role: role_key;
  readonly user: SeedUser;
}

export interface SeedSection {
  readonly name: string;
  readonly capacity: number;
}

export interface SeedClass {
  readonly name: string;
  readonly code: string;
  readonly sortOrder: number;
  readonly sections: readonly SeedSection[];
}

export interface SeedSubject {
  readonly name: string;
  readonly code: string;
}

export interface SeedAcademicYear {
  readonly name: string;
  readonly startsOn: string;
  readonly endsOn: string;
}

/** 05_Schema §9: a current academic year, 3 classes x 2 sections, subjects. */
export interface SeedAcademicStructure {
  readonly academicYear: SeedAcademicYear;
  readonly classes: readonly SeedClass[];
  readonly subjects: readonly SeedSubject[];
}

export interface SeedSchool {
  readonly name: string;
  readonly slug: string;
  readonly timezone: string;
  readonly locale: "bn" | "en";
  readonly currency: string;
  readonly memberships: readonly SeedMembership[];
  readonly academic: SeedAcademicStructure;
}

export interface SeedDataset {
  readonly superAdmin: SeedUser;
  readonly schools: readonly SeedSchool[];
}

/** Shared deterministic academic structure for every seeded tenant. */
export const SEED_ACADEMIC_STRUCTURE: SeedAcademicStructure = {
  academicYear: {
    name: "2026",
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
  },
  classes: [
    {
      name: "Class 6",
      code: "C6",
      sortOrder: 10,
      sections: [
        { name: "A", capacity: 40 },
        { name: "B", capacity: 40 },
      ],
    },
    {
      name: "Class 7",
      code: "C7",
      sortOrder: 20,
      sections: [
        { name: "A", capacity: 40 },
        { name: "B", capacity: 40 },
      ],
    },
    {
      name: "Class 8",
      code: "C8",
      sortOrder: 30,
      sections: [
        { name: "A", capacity: 40 },
        { name: "B", capacity: 40 },
      ],
    },
  ],
  subjects: [
    { name: "Bangla", code: "BAN" },
    { name: "English", code: "ENG" },
    { name: "Mathematics", code: "MATH" },
  ],
};

function schoolMembers(
  key: "a" | "b",
  label: string,
): readonly SeedMembership[] {
  return [
    {
      role: "school_admin",
      user: {
        email: `admin.${key}@seed.example.test`,
        name: `${label} Admin`,
        locale: "bn",
      },
    },
    {
      role: "teacher",
      user: {
        email: `teacher.${key}@seed.example.test`,
        name: `${label} Teacher`,
        locale: "bn",
      },
    },
    {
      role: "accountant",
      user: {
        email: `accountant.${key}@seed.example.test`,
        name: `${label} Accountant`,
        locale: "bn",
      },
    },
  ];
}

export const SEED_DATA: SeedDataset = {
  superAdmin: {
    email: "super.admin@seed.example.test",
    name: "Platform Super Admin",
    locale: "en",
    platformRole: "super_admin",
  },
  schools: [
    {
      name: "Seed School A",
      slug: "seed-school-a",
      timezone: "Asia/Dhaka",
      locale: "bn",
      currency: "BDT",
      memberships: schoolMembers("a", "Seed School A"),
      academic: SEED_ACADEMIC_STRUCTURE,
    },
    {
      name: "Seed School B",
      slug: "seed-school-b",
      timezone: "Asia/Dhaka",
      locale: "bn",
      currency: "BDT",
      memberships: schoolMembers("b", "Seed School B"),
      academic: SEED_ACADEMIC_STRUCTURE,
    },
  ],
};
