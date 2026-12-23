import type { platform_role, role_key } from "../../generated/prisma/client.js";

/**
 * Seed dataset (05_Schema.md §9) — dev/test only, never production.
 *
 * Deterministic identities so `db:seed` is idempotent: a second run finds the
 * same emails/slugs and creates nothing. Emails use the reserved `.test` TLD
 * and contain no real personal data.
 *
 * Scope: account/tenant scaffolding that the P1 schema can hold today — one
 * Super Admin and two tenants (A, B) with admin/teacher/accountant members.
 * The remaining §9 fixtures land with their tables: password credentials
 * (P3-03), current academic year + classes/sections (P7), students (P8),
 * default grading scale (P11), invoices/payments (P10).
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

export interface SeedSchool {
  readonly name: string;
  readonly slug: string;
  readonly timezone: string;
  readonly locale: "bn" | "en";
  readonly currency: string;
  readonly memberships: readonly SeedMembership[];
}

export interface SeedDataset {
  readonly superAdmin: SeedUser;
  readonly schools: readonly SeedSchool[];
}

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
    },
    {
      name: "Seed School B",
      slug: "seed-school-b",
      timezone: "Asia/Dhaka",
      locale: "bn",
      currency: "BDT",
      memberships: schoolMembers("b", "Seed School B"),
    },
  ],
};
