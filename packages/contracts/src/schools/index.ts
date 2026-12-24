import { z } from "zod";

/**
 * School profile & settings contracts (P5-01, 05_Schema §3.2, Business Spec
 * §3.2). Every request schema is a `z.strictObject` so unknown keys — in
 * particular `status`, `slug`, `schoolId` — are rejected (S-04); status
 * changes belong to the platform module (P14).
 */

export const SCHOOL_LOCALES = ["bn", "en"] as const;
export const SchoolLocaleSchema = z.enum(SCHOOL_LOCALES);
export type SchoolLocale = z.infer<typeof SchoolLocaleSchema>;

export const SCHOOL_NAME_MIN_LENGTH = 2;
export const SCHOOL_NAME_MAX_LENGTH = 150;

/** IANA timezone name; `Intl` is available in both Node and the browser. */
export function isValidTimeZone(value: string): boolean {
  if (value.length === 0 || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const TimeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(isValidTimeZone, "Enter a valid IANA timezone, e.g. Asia/Dhaka.");

export const CurrencySchema = z
  .string()
  .trim()
  .regex(/^[A-Z]{3}$/, "Use a 3-letter ISO currency code, e.g. BDT.");

export const SchoolStatusSchema = z.enum([
  "pending",
  "active",
  "suspended",
  "archived",
]);

/** `GET /schools/current` payload. */
export const SchoolProfileSchema = z.strictObject({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  status: SchoolStatusSchema,
  timezone: z.string(),
  locale: SchoolLocaleSchema,
  currency: z.string(),
  version: z.number().int().min(1),
  suspendedAt: z.string().nullable(),
});
export type SchoolProfile = z.infer<typeof SchoolProfileSchema>;

/** `PATCH /schools/current` — optimistic `version` is required (TRD §3.5). */
export const UpdateSchoolSchema = z
  .strictObject({
    name: z
      .string()
      .trim()
      .min(SCHOOL_NAME_MIN_LENGTH)
      .max(SCHOOL_NAME_MAX_LENGTH)
      .optional(),
    timezone: TimeZoneSchema.optional(),
    locale: SchoolLocaleSchema.optional(),
    currency: CurrencySchema.optional(),
    version: z.number().int().min(1),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.timezone !== undefined ||
      value.locale !== undefined ||
      value.currency !== undefined,
    { message: "Nothing to update." },
  );
export type UpdateSchoolInput = z.infer<typeof UpdateSchoolSchema>;

export const ATTENDANCE_EDIT_WINDOW_MIN_HOURS = 0;
export const ATTENDANCE_EDIT_WINDOW_MAX_HOURS = 720;

/**
 * `GET /schools/current/settings` payload. `storageQuotaBytes` is a decimal
 * string (bigint values never travel as JS numbers).
 */
export const SchoolSettingsSchema = z.strictObject({
  attendanceEditWindowHours: z
    .number()
    .int()
    .min(ATTENDANCE_EDIT_WINDOW_MIN_HOURS)
    .max(ATTENDANCE_EDIT_WINDOW_MAX_HOURS),
  allowPaymentSelfVerify: z.boolean(),
  studentCodeFormat: z.string(),
  cancelledSessionsCountInPercentage: z.boolean(),
  storageQuotaBytes: z.string(),
  version: z.number().int().min(1),
});
export type SchoolSettings = z.infer<typeof SchoolSettingsSchema>;

/** `PATCH /schools/current/settings` (optimistic `version`, TRD §3.5). */
export const UpdateSchoolSettingsSchema = z
  .strictObject({
    attendanceEditWindowHours: z
      .number()
      .int()
      .min(ATTENDANCE_EDIT_WINDOW_MIN_HOURS)
      .max(ATTENDANCE_EDIT_WINDOW_MAX_HOURS)
      .optional(),
    allowPaymentSelfVerify: z.boolean().optional(),
    studentCodeFormat: z.string().trim().min(1).max(32).optional(),
    cancelledSessionsCountInPercentage: z.boolean().optional(),
    version: z.number().int().min(1),
  })
  .refine(
    (value) =>
      value.attendanceEditWindowHours !== undefined ||
      value.allowPaymentSelfVerify !== undefined ||
      value.studentCodeFormat !== undefined ||
      value.cancelledSessionsCountInPercentage !== undefined,
    { message: "Nothing to update." },
  );
export type UpdateSchoolSettingsInput = z.infer<
  typeof UpdateSchoolSettingsSchema
>;
