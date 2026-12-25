import { describe, expect, it } from "vitest";
import {
  AuthMeSchema,
  AuthStatusSchema,
  ChangePasswordSchema,
  CsrfTokenSchema,
  ForgotPasswordSchema,
  LoginSchema,
  RegisterSchema,
  ResendVerificationSchema,
  ResetPasswordSchema,
  SessionListSchema,
  VerifyEmailSchema,
  type AuthMe,
} from "@sms/contracts";
import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  hasPermission,
  permissionsForRole,
} from "@sms/contracts";

// P3-01: auth contracts (request/response schemas) + permission map.

const PW_VALID = ["correct", "horse", "battery"].join("-");
const PW_OTHER = ["another", "good", "passphrase"].join("-");
const PW_CURRENT = ["current", "secret", "phrase"].join("-");
const PW_NEW = ["brand", "new", "secret", "phrase"].join("-");
const PW_UNICODE =
  "\u09aa\u09be\u09b8\u0993\u09af\u09bc\u09be\u09b0\u09cd\u09a1" + "-12345";
const RESET_TOKEN = ["reset", "token", "value", "1234"].join("-");

const registerBase = {
  name: "Rahim",
  email: "rahim@example.test",
  schoolName: "Dhaka Model School",
};

describe("P3-01: auth request schemas", () => {
  it("parses a valid register body and lower-cases the email", () => {
    const parsed = RegisterSchema.parse({
      name: "  Rahim Uddin  ",
      email: "  Rahim.Uddin@Example.TEST ",
      password: PW_VALID,
      schoolName: "Dhaka Model School",
    });
    expect(parsed.email).toBe("rahim.uddin@example.test");
    expect(parsed.name).toBe("Rahim Uddin");
    expect(parsed.schoolName).toBe("Dhaka Model School");
  });

  it("rejects unknown keys that would escalate privilege (S-04, test 12)", () => {
    for (const extra of [
      { role: "school_admin" },
      { schoolId: "00000000-0000-7000-8000-000000000001" },
      { platformRole: "super_admin" },
      { emailVerified: true },
    ]) {
      const result = RegisterSchema.safeParse({
        ...registerBase,
        password: PW_VALID,
        ...extra,
      });
      expect(result.success, JSON.stringify(extra)).toBe(false);
    }
  });

  it("enforces password length 10-128 (unicode allowed, no composition rules)", () => {
    expect(
      RegisterSchema.safeParse({ ...registerBase, password: "short" }).success,
    ).toBe(false);
    expect(
      RegisterSchema.safeParse({ ...registerBase, password: "x".repeat(9) })
        .success,
    ).toBe(false);
    expect(
      RegisterSchema.safeParse({ ...registerBase, password: "x".repeat(10) })
        .success,
    ).toBe(true);
    expect(
      RegisterSchema.safeParse({ ...registerBase, password: PW_UNICODE })
        .success,
    ).toBe(true);
    expect(
      RegisterSchema.safeParse({ ...registerBase, password: "x".repeat(129) })
        .success,
    ).toBe(false);
  });

  it("validates login with optional rememberMe / totp fields, strict keys", () => {
    expect(
      LoginSchema.parse({
        email: "A@B.TEST",
        password: PW_OTHER,
        rememberMe: true,
        totpCode: "123456",
      }).email,
    ).toBe("a@b.test");
    expect(
      LoginSchema.safeParse({
        email: "a@b.test",
        password: PW_OTHER,
        role: "school_admin",
      }).success,
    ).toBe(false);
    expect(
      LoginSchema.safeParse({
        email: "a@b.test",
        password: PW_OTHER,
        totpCode: "12345",
      }).success,
    ).toBe(false);
  });

  it("validates verify/resend/forgot/reset/change schemas", () => {
    expect(
      VerifyEmailSchema.safeParse({ email: "a@b.test", code: "123456" })
        .success,
    ).toBe(true);
    expect(
      VerifyEmailSchema.safeParse({ email: "a@b.test", code: "12345" }).success,
    ).toBe(false);
    expect(
      ResendVerificationSchema.safeParse({ email: "a@b.test" }).success,
    ).toBe(true);
    expect(
      ForgotPasswordSchema.safeParse({ email: "not-an-email" }).success,
    ).toBe(false);
    expect(
      ResetPasswordSchema.safeParse({
        token: RESET_TOKEN,
        password: PW_NEW,
      }).success,
    ).toBe(true);
    expect(
      ChangePasswordSchema.safeParse({
        currentPassword: PW_CURRENT,
        newPassword: PW_NEW,
      }).success,
    ).toBe(true);
  });

  it("parses response contracts", () => {
    const me: AuthMe = {
      user: {
        id: "00000000-0000-7000-8000-000000000001",
        email: "admin@example.test",
        name: "Admin",
        locale: "bn",
        emailVerified: true,
        platformRole: "none",
      },
      memberships: [
        {
          schoolId: "00000000-0000-7000-8000-000000000002",
          schoolName: "Dhaka Model School",
          role: "school_admin",
          status: "active",
        },
      ],
      activeSchoolId: "00000000-0000-7000-8000-000000000002",
      permissions: ["users.read"],
      support: null,
    };
    expect(AuthMeSchema.parse(me)).toEqual(me);
    expect(AuthStatusSchema.parse({ status: "verification_sent" }).status).toBe(
      "verification_sent",
    );
    expect(
      CsrfTokenSchema.safeParse({ csrfToken: "abcdefghijklmnop" }).success,
    ).toBe(true);
    expect(CsrfTokenSchema.safeParse({ csrfToken: "short" }).success).toBe(
      false,
    );
    expect(
      SessionListSchema.parse({
        items: [
          {
            id: "00000000-0000-7000-8000-000000000003",
            createdAt: "2026-12-23T10:00:00.000Z",
            lastSeenAt: "2026-12-23T10:00:00.000Z",
            ip: "127.0.0.1",
            userAgent: "vitest",
            current: true,
          },
        ],
      }).items,
    ).toHaveLength(1);
  });
});

describe("P3-01: permission catalog & role bundles", () => {
  it("defines unique permission keys and covers the baseline catalog", () => {
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length);
    for (const key of [
      "users.read",
      "users.manage",
      "students.read",
      "students.write",
      "attendance.read",
      "attendance.write",
      "attendance.finalize",
      "fees.payments.record",
      "fees.payments.verify",
      "marks.enter",
      "results.publish",
      "audit.read",
      "files.upload",
      "files.read",
      "files.delete",
    ] as const) {
      expect(PERMISSIONS).toContain(key);
    }
  });

  it("keeps every role bundle within the catalog and matches the role matrix", () => {
    for (const role of [
      "school_admin",
      "teacher",
      "accountant",
      "super_admin",
    ] as const) {
      for (const permission of ROLE_PERMISSIONS[role]) {
        expect(PERMISSIONS).toContain(permission);
      }
    }
    expect(hasPermission("school_admin", "users.manage")).toBe(true);
    expect(hasPermission("school_admin", "fees.payments.verify")).toBe(true);
    expect(hasPermission("teacher", "students.read")).toBe(true);
    expect(hasPermission("teacher", "fees.payments.verify")).toBe(false);
    expect(hasPermission("teacher", "users.manage")).toBe(false);
    expect(hasPermission("accountant", "fees.payments.record")).toBe(true);
    expect(hasPermission("accountant", "users.read")).toBe(false);
    expect(hasPermission("accountant", "marks.enter")).toBe(false);
    expect(permissionsForRole("super_admin")).toEqual([]);
    const copy = permissionsForRole("teacher");
    copy.push("audit.read");
    expect(hasPermission("teacher", "audit.read")).toBe(false);
  });
});
