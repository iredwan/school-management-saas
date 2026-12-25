import { z } from "zod";
import { AuditLogItemSchema, AuditLogQuerySchema } from "../audit/index.js";
import { PageQuerySchema, paginatedSchema } from "../pagination/index.js";
import { SchoolStatusSchema } from "../schools/index.js";

/**
 * Platform administration contracts (P14-01, US-070, AppFlow §5.12).
 * Only a `platform_role = super_admin` session may call these routes; the
 * cross-tenant reads run in `platform_mode` (05_Schema §2.2 `platform_read`).
 * Every request schema is a `z.strictObject` so unknown keys are rejected.
 */

export const PLATFORM_SCHOOL_SORT_FIELDS = [
  "name",
  "status",
  "createdAt",
] as const;
export type PlatformSchoolSortField =
  (typeof PLATFORM_SCHOOL_SORT_FIELDS)[number];

export const PlatformSchoolQuerySchema = PageQuerySchema(
  PLATFORM_SCHOOL_SORT_FIELDS,
).extend({
  status: SchoolStatusSchema.optional(),
});
export type PlatformSchoolQuery = z.infer<typeof PlatformSchoolQuerySchema>;

export const PlatformSchoolItemSchema = z.strictObject({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  status: SchoolStatusSchema,
  timezone: z.string(),
  locale: z.enum(["bn", "en"]),
  currency: z.string(),
  createdAt: z.string(),
  suspendedAt: z.string().nullable(),
  suspendedReason: z.string().nullable(),
  /** Active memberships of the school (support triage signal). */
  activeMembers: z.number().int().min(0),
  version: z.number().int().min(1),
});
export type PlatformSchoolItem = z.infer<typeof PlatformSchoolItemSchema>;

export const PlatformSchoolListSchema = paginatedSchema(
  PlatformSchoolItemSchema,
);
export type PlatformSchoolList = z.infer<typeof PlatformSchoolListSchema>;

/** Approve (pending → active, suspended → active) / archive: optimistic version. */
export const PlatformSchoolActionSchema = z.strictObject({
  version: z.number().int().min(1),
});
export type PlatformSchoolActionInput = z.infer<
  typeof PlatformSchoolActionSchema
>;

/** Suspend requires a reason (shown to the school admin; audited). */
export const SuspendPlatformSchoolSchema = z.strictObject({
  reason: z.string().trim().min(3).max(500),
  version: z.number().int().min(1),
});
export type SuspendPlatformSchoolInput = z.infer<
  typeof SuspendPlatformSchoolSchema
>;

export const PLATFORM_USER_SORT_FIELDS = [
  "name",
  "email",
  "createdAt",
  "lastLoginAt",
] as const;
export type PlatformUserSortField = (typeof PLATFORM_USER_SORT_FIELDS)[number];

export const PlatformUserQuerySchema = PageQuerySchema(
  PLATFORM_USER_SORT_FIELDS,
).extend({
  status: z.enum(["active", "disabled"]).optional(),
});
export type PlatformUserQuery = z.infer<typeof PlatformUserQuerySchema>;

export const PlatformUserMembershipSchema = z.strictObject({
  schoolId: z.string().uuid(),
  schoolName: z.string(),
  role: z.enum(["school_admin", "teacher", "accountant"]),
  status: z.enum(["active", "suspended", "removed"]),
});
export type PlatformUserMembership = z.infer<
  typeof PlatformUserMembershipSchema
>;

export const PlatformUserItemSchema = z.strictObject({
  id: z.string().uuid(),
  email: z.string(),
  name: z.string(),
  status: z.enum(["active", "disabled"]),
  platformRole: z.enum(["none", "super_admin"]),
  emailVerified: z.boolean(),
  lastLoginAt: z.string().nullable(),
  createdAt: z.string(),
  memberships: z.array(PlatformUserMembershipSchema),
});
export type PlatformUserItem = z.infer<typeof PlatformUserItemSchema>;

export const PlatformUserListSchema = paginatedSchema(PlatformUserItemSchema);
export type PlatformUserList = z.infer<typeof PlatformUserListSchema>;

/** Cross-tenant audit feed items carry the owning school (AppFlow §5.12). */
export const PlatformAuditLogItemSchema = AuditLogItemSchema.extend({
  schoolId: z.string().uuid().nullable(),
  schoolName: z.string().nullable(),
});
export type PlatformAuditLogItem = z.infer<typeof PlatformAuditLogItemSchema>;

export const PlatformAuditLogFeedSchema = z.strictObject({
  items: z.array(PlatformAuditLogItemSchema),
  nextCursor: z.string().nullable(),
});
export type PlatformAuditLogFeed = z.infer<typeof PlatformAuditLogFeedSchema>;

export const PlatformAuditLogQuerySchema = AuditLogQuerySchema.extend({
  schoolId: z.string().uuid().optional(),
});
export type PlatformAuditLogQuery = z.infer<typeof PlatformAuditLogQuerySchema>;

/**
 * Support mode context (`GET /auth/me`): the Super Admin is viewing one
 * school's workspace read-only; the banner is shown while this is non-null.
 */
export const SupportContextSchema = z.strictObject({
  schoolId: z.string().uuid(),
  schoolName: z.string(),
});
export type SupportContext = z.infer<typeof SupportContextSchema>;
