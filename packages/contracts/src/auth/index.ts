import { z } from "zod";
import { SupportContextSchema } from "../platform/index.js";

/**
 * Auth request/response contracts (P3-01, TRD §6). Every request schema is a
 * `z.strictObject` so unknown keys — notably `role`, `schoolId`,
 * `emailVerified`, `platformRole` — are rejected (S-04, Business Spec §5.3 #12).
 */

export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;
export const OTP_CODE_LENGTH = 6;

export const EmailSchema = z
  .string()
  .trim()
  .max(EMAIL_MAX_LENGTH)
  .pipe(z.email())
  .transform((value) => value.toLowerCase());

export const PasswordSchema = z
  .string()
  .min(
    PASSWORD_MIN_LENGTH,
    `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`,
  )
  .max(
    PASSWORD_MAX_LENGTH,
    `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`,
  );

export const PersonNameSchema = z.string().trim().min(1).max(120);
export const SchoolNameSchema = z.string().trim().min(2).max(150);
export const OtpCodeSchema = z
  .string()
  .regex(/^\d{6}$/, "Enter the 6-digit code.");

export const RegisterSchema = z.strictObject({
  name: PersonNameSchema,
  email: EmailSchema,
  password: PasswordSchema,
  schoolName: SchoolNameSchema,
});
export type RegisterInput = z.infer<typeof RegisterSchema>;

export const LoginSchema = z.strictObject({
  email: EmailSchema,
  // Login never enforces the password policy — just a bounded string.
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  rememberMe: z.boolean().optional(),
  /** Super Admin TOTP code (D-4); ignored for other accounts. */
  totpCode: z
    .string()
    .regex(/^\d{6}$/, "Enter the 6-digit code.")
    .optional(),
  recoveryCode: z.string().trim().min(6).max(64).optional(),
});
export type LoginInput = z.infer<typeof LoginSchema>;

export const VerifyEmailSchema = z.strictObject({
  email: EmailSchema,
  code: OtpCodeSchema,
});
export type VerifyEmailInput = z.infer<typeof VerifyEmailSchema>;

export const ResendVerificationSchema = z.strictObject({
  email: EmailSchema,
});
export type ResendVerificationInput = z.infer<typeof ResendVerificationSchema>;

export const ForgotPasswordSchema = z.strictObject({
  email: EmailSchema,
});
export type ForgotPasswordInput = z.infer<typeof ForgotPasswordSchema>;

export const ResetPasswordSchema = z.strictObject({
  token: z.string().trim().min(1).max(512),
  password: PasswordSchema,
});
export type ResetPasswordInput = z.infer<typeof ResetPasswordSchema>;

export const ChangePasswordSchema = z.strictObject({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  newPassword: PasswordSchema,
});
export type ChangePasswordInput = z.infer<typeof ChangePasswordSchema>;

export const MembershipRoleSchema = z.enum([
  "school_admin",
  "teacher",
  "accountant",
]);
export type MembershipRole = z.infer<typeof MembershipRoleSchema>;

export const MembershipSummarySchema = z.strictObject({
  schoolId: z.string().uuid(),
  schoolName: z.string(),
  role: MembershipRoleSchema,
  status: z.enum(["active", "suspended", "removed"]),
});
export type MembershipSummary = z.infer<typeof MembershipSummarySchema>;

export const MeUserSchema = z.strictObject({
  id: z.string().uuid(),
  email: z.string(),
  name: z.string(),
  locale: z.enum(["bn", "en"]),
  emailVerified: z.boolean(),
  platformRole: z.enum(["none", "super_admin"]),
});
export type MeUser = z.infer<typeof MeUserSchema>;

/**
 * `GET /auth/me` payload (also returned by verify-email / login). `support`
 * is non-null while a Super Admin views one school read-only (P14-01).
 */
export const AuthMeSchema = z.strictObject({
  user: MeUserSchema,
  memberships: z.array(MembershipSummarySchema),
  activeSchoolId: z.string().uuid().nullable(),
  permissions: z.array(z.string()),
  support: SupportContextSchema.nullable(),
});
export type AuthMe = z.infer<typeof AuthMeSchema>;

/** Generic acknowledgement for register / resend / forgot / logout. */
export const AuthStatusSchema = z.strictObject({
  status: z.enum(["verification_sent", "sent", "ok", "revoked"]),
});
export type AuthStatus = z.infer<typeof AuthStatusSchema>;

export const CsrfTokenSchema = z.strictObject({
  csrfToken: z.string().min(16).max(128),
});
export type CsrfToken = z.infer<typeof CsrfTokenSchema>;

export const SessionInfoSchema = z.strictObject({
  id: z.string().uuid(),
  createdAt: z.string(),
  lastSeenAt: z.string(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  current: z.boolean(),
});
export type SessionInfo = z.infer<typeof SessionInfoSchema>;

export const SessionListSchema = z.strictObject({
  items: z.array(SessionInfoSchema),
});
export type SessionList = z.infer<typeof SessionListSchema>;

/** `POST /auth/active-school` body (P5-02): the school to activate. */
export const ActiveSchoolSchema = z.strictObject({
  schoolId: z.string().uuid(),
});
export type ActiveSchoolInput = z.infer<typeof ActiveSchoolSchema>;

export const RevokeOthersResultSchema = z.strictObject({
  revoked: z.number().int().min(0),
});
export type RevokeOthersResult = z.infer<typeof RevokeOthersResultSchema>;

/** Frontend `/auth/error?code=` values (AppFlow §4). */
export const OAUTH_ERROR_CODES = [
  "state_mismatch",
  "google_unverified_email",
  "account_exists_unverified",
  "access_denied",
  "google_failed",
] as const;
export type OAuthErrorCode = (typeof OAUTH_ERROR_CODES)[number];
