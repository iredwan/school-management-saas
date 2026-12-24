import { describe, expect, it } from "vitest";
import { SEED_DATA } from "./seed-data.js";
import { assertSeedAllowed } from "./seed.js";

describe("P1-10: seed dataset (05_Schema §9)", () => {
  const allUsers = [
    SEED_DATA.superAdmin,
    ...SEED_DATA.schools.flatMap((school) =>
      school.memberships.map((membership) => membership.user),
    ),
  ];

  it("has one Super Admin and two tenants (A, B)", () => {
    expect(SEED_DATA.superAdmin.platformRole).toBe("super_admin");
    expect(SEED_DATA.schools).toHaveLength(2);
    expect(SEED_DATA.schools.map((school) => school.slug)).toEqual([
      "seed-school-a",
      "seed-school-b",
    ]);
  });

  it("gives every tenant an admin, a teacher and an accountant", () => {
    for (const school of SEED_DATA.schools) {
      expect(
        school.memberships.map((membership) => membership.role).sort(),
      ).toEqual(["accountant", "school_admin", "teacher"]);
    }
  });

  it("uses unique, lower-case synthetic emails (.test TLD, no real PII)", () => {
    const emails = allUsers.map((user) => user.email);
    expect(new Set(emails).size).toBe(emails.length);
    for (const email of emails) {
      expect(email).toBe(email.toLowerCase());
      expect(email.endsWith("@seed.example.test")).toBe(true);
    }
    for (const user of allUsers) {
      expect(user.name.length).toBeGreaterThan(0);
      expect(user.name.length).toBeLessThanOrEqual(120);
    }
  });

  it("defines the P7 academic structure for both tenants (3 classes x 2 sections)", () => {
    for (const school of SEED_DATA.schools) {
      const { academicYear, classes, subjects } = school.academic;
      expect(academicYear.startsOn < academicYear.endsOn).toBe(true);
      expect(classes).toHaveLength(3);
      for (const classRow of classes) {
        expect(classRow.sections).toHaveLength(2);
        expect(classRow.sections.every((section) => section.capacity > 0)).toBe(
          true,
        );
      }
      expect(new Set(classes.map((classRow) => classRow.code)).size).toBe(3);
      expect(subjects.length).toBeGreaterThan(0);
      expect(new Set(subjects.map((subject) => subject.code)).size).toBe(
        subjects.length,
      );
    }
  });

  it("uses slugs matching the schools CHECK (^[a-z0-9-]{3,63}$)", () => {
    for (const school of SEED_DATA.schools) {
      expect(school.slug).toMatch(/^[a-z0-9-]{3,63}$/);
      expect(school.name.length).toBeGreaterThanOrEqual(2);
      expect(school.name.length).toBeLessThanOrEqual(150);
      expect(["bn", "en"]).toContain(school.locale);
    }
  });
});

describe("P1-10: production guard", () => {
  it("refuses to seed when NODE_ENV=production", () => {
    expect(() => assertSeedAllowed({ NODE_ENV: "production" })).toThrow(
      /refuses to run when NODE_ENV=production/,
    );
  });

  it("allows development/test environments (and unset NODE_ENV)", () => {
    expect(() => assertSeedAllowed({ NODE_ENV: "development" })).not.toThrow();
    expect(() => assertSeedAllowed({ NODE_ENV: "test" })).not.toThrow();
    expect(() => assertSeedAllowed({})).not.toThrow();
  });
});
