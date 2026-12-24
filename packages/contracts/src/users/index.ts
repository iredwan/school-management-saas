import { z } from "zod";
import { EmailSchema, MembershipRoleSchema } from "../auth/index.js";
import { PageQuerySchema, paginatedSchema } from "../pagination/index.js";

/**
 * Users & memberships contracts (P5-03). Every request schema is a strict
 * object: `schoolId` is NEVER accepted from client input (S-03) and role
 * changes go through their own endpoint (P5-05).
 */

export const MembershipStatusSchema = z.enum([
  "active",
  "suspended",
  "removed",
]);

export const USER_LIST_SORT_FIELDS = [
  "name",
  "email",
  "role",
  "status",
  "lastLoginAt",
  "createdAt",
] as const;
export type UserListSortField = (typeof USER_LIST_SORT_FIELDS)[number];

/** `GET /users` query: shared paging/search/sort + role and status filters. */
export const UserListQuerySchema = PageQuerySchema(
  USER_LIST_SORT_FIELDS,
).extend({
  role: MembershipRoleSchema.optional(),
  status: MembershipStatusSchema.optional(),
});
export type UserListQuery = z.infer<typeof UserListQuerySchema>;

export const UserListItemSchema = z.strictObject({
  membershipId: z.string().uuid(),
  userId: z.string().uuid(),
  name: z.string(),
  email: z.string(),
  emailVerified: z.boolean(),
  role: MembershipRoleSchema,
  status: MembershipStatusSchema,
  lastLoginAt: z.string().nullable(),
  joinedAt: z.string(),
});
export type UserListItem = z.infer<typeof UserListItemSchema>;

export const UserListSchema = paginatedSchema(UserListItemSchema);
export type UserList = z.infer<typeof UserListSchema>;

// ---------------------------------------------------------------------------
// Invitations (P5-04, US-005, Business Spec §4.1.1): hashed single-use token,
// ≤ 72 h expiry, one pending invitation per school+email.
// ---------------------------------------------------------------------------

export const INVITATION_TTL_HOURS = 72;
export const INVITATION_TOKEN_MIN_LENGTH = 16;
export const INVITATION_TOKEN_MAX_LENGTH = 200;

export const CreateInvitationSchema = z.strictObject({
  email: EmailSchema,
  role: MembershipRoleSchema,
});
export type CreateInvitationInput = z.infer<typeof CreateInvitationSchema>;

export const InvitationCreatedSchema = z.strictObject({
  id: z.string().uuid(),
  email: z.string(),
  role: MembershipRoleSchema,
  expiresAt: z.string(),
});
export type InvitationCreated = z.infer<typeof InvitationCreatedSchema>;

export const InvitationListItemSchema = z.strictObject({
  id: z.string().uuid(),
  email: z.string(),
  role: MembershipRoleSchema,
  expiresAt: z.string(),
  createdAt: z.string(),
  invitedByName: z.string().nullable(),
});
export type InvitationListItem = z.infer<typeof InvitationListItemSchema>;

export const InvitationListSchema = z.strictObject({
  items: z.array(InvitationListItemSchema),
});
export type InvitationList = z.infer<typeof InvitationListSchema>;

export const AcceptInvitationSchema = z.strictObject({
  token: z
    .string()
    .min(INVITATION_TOKEN_MIN_LENGTH)
    .max(INVITATION_TOKEN_MAX_LENGTH),
});
export type AcceptInvitationInput = z.infer<typeof AcceptInvitationSchema>;

/** Public preview of an invitation (only ever shown for a valid token). */
export const InvitationPreviewSchema = z.strictObject({
  schoolName: z.string(),
  email: z.string(),
  role: MembershipRoleSchema,
  expiresAt: z.string(),
});
export type InvitationPreview = z.infer<typeof InvitationPreviewSchema>;

/** `GET /invitations/preview?token=` query (public, strict). */
export const InvitationPreviewQuerySchema = z.strictObject({
  token: z
    .string()
    .min(INVITATION_TOKEN_MIN_LENGTH)
    .max(INVITATION_TOKEN_MAX_LENGTH),
});
export type InvitationPreviewQuery = z.infer<
  typeof InvitationPreviewQuerySchema
>;

// ---------------------------------------------------------------------------
// Membership management (P5-05, US-005, Business Spec §11 "User/role"):
// role change requires re-authentication; self-change and the last School
// Admin are refused; suspension/removal revoke the target's sessions.
// ---------------------------------------------------------------------------

export const ChangeRoleSchema = z.strictObject({
  role: MembershipRoleSchema,
  currentPassword: z.string().min(1).max(200),
});
export type ChangeRoleInput = z.infer<typeof ChangeRoleSchema>;
