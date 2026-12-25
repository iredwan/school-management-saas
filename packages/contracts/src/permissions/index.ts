/**
 * Permission catalog & fixed role bundles (Business Spec §3.3, ADR-006).
 * Roles are fixed; role = default bundle of permission keys. New endpoints
 * must use a key from this list (or add one here + document it).
 */
export const PERMISSIONS = [
  "users.read",
  "users.manage",
  "students.read",
  "students.write",
  "teachers.read",
  "teachers.write",
  "admissions.review",
  "promotions.execute",
  "attendance.read",
  "attendance.write",
  "attendance.finalize",
  "fees.invoices.manage",
  "fees.payments.record",
  "fees.payments.verify",
  "fees.payments.void",
  "exams.manage",
  "marks.enter",
  "results.publish",
  "results.correct",
  "notices.read",
  "notices.publish",
  "reports.view",
  "reports.export",
  "audit.read",
  "files.upload",
  "files.read",
  "files.delete",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export type SchoolRole = "school_admin" | "teacher" | "accountant";
export type Role = SchoolRole | "super_admin";

export const SCHOOL_ROLES: readonly SchoolRole[] = [
  "school_admin",
  "teacher",
  "accountant",
];

/**
 * Permission keys granted by each role (derived from Business Spec §3.2/§3.3).
 * The Super Admin operates through platform endpoints (platformMode) and has
 * no implicit school-role bundle; school-scoped checks never apply to it.
 */
export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  school_admin: [
    "users.read",
    "users.manage",
    "students.read",
    "students.write",
    "teachers.read",
    "teachers.write",
    "admissions.review",
    "promotions.execute",
    "attendance.read",
    "attendance.write",
    "attendance.finalize",
    "fees.invoices.manage",
    "fees.payments.record",
    "fees.payments.verify",
    "fees.payments.void",
    "exams.manage",
    "marks.enter",
    "results.publish",
    "results.correct",
    "notices.read",
    "notices.publish",
    "reports.view",
    "reports.export",
    "audit.read",
    "files.upload",
    "files.read",
    "files.delete",
  ],
  teacher: [
    "students.read",
    "teachers.read",
    "attendance.read",
    "attendance.write",
    "attendance.finalize",
    "marks.enter",
    "notices.read",
    "reports.view",
    "files.upload",
    "files.read",
  ],
  accountant: [
    "students.read",
    "fees.invoices.manage",
    "fees.payments.record",
    "fees.payments.verify",
    "fees.payments.void",
    "notices.read",
    "reports.view",
    "reports.export",
    "files.upload",
    "files.read",
    "files.delete",
  ],
  super_admin: [],
};

/**
 * Read-only bundle granted while a Super Admin is in support mode (P14-01,
 * AppFlow §5.12 "read-only impersonation context"). Support mode never gets a
 * write permission: every mutation stays refused by `PermissionGuard`.
 */
export const SUPPORT_MODE_PERMISSIONS: readonly Permission[] = [
  "users.read",
  "students.read",
  "teachers.read",
  "attendance.read",
  "notices.read",
  "reports.view",
  "audit.read",
  "files.read",
];

export function permissionsForRole(role: Role): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
