import { z } from "zod";

export const schoolStatusValues = [
  "pending",
  "active",
  "suspended",
  "archived",
] as const;
export type SchoolStatus = (typeof schoolStatusValues)[number];
export const schoolStatusSchema = z.enum(schoolStatusValues);

export const userStatusValues = ["active", "disabled"] as const;
export type UserStatus = (typeof userStatusValues)[number];
export const userStatusSchema = z.enum(userStatusValues);

export const platformRoleValues = ["none", "super_admin"] as const;
export type PlatformRole = (typeof platformRoleValues)[number];
export const platformRoleSchema = z.enum(platformRoleValues);

export const roleKeyValues = ["school_admin", "teacher", "accountant"] as const;
export type RoleKey = (typeof roleKeyValues)[number];
export const roleKeySchema = z.enum(roleKeyValues);

export const membershipStatusValues = [
  "active",
  "suspended",
  "removed",
] as const;
export type MembershipStatus = (typeof membershipStatusValues)[number];
export const membershipStatusSchema = z.enum(membershipStatusValues);

export const genderValues = ["male", "female", "other", "unspecified"] as const;
export type Gender = (typeof genderValues)[number];
export const genderSchema = z.enum(genderValues);

export const personStatusValues = [
  "active",
  "inactive",
  "graduated",
  "transferred",
] as const;
export type PersonStatus = (typeof personStatusValues)[number];
export const personStatusSchema = z.enum(personStatusValues);

export const academicYearStatusValues = [
  "planned",
  "active",
  "closed",
] as const;
export type AcademicYearStatus = (typeof academicYearStatusValues)[number];
export const academicYearStatusSchema = z.enum(academicYearStatusValues);

export const enrollmentStatusValues = [
  "active",
  "promoted",
  "completed",
  "withdrawn",
  "repeated",
] as const;
export type EnrollmentStatus = (typeof enrollmentStatusValues)[number];
export const enrollmentStatusSchema = z.enum(enrollmentStatusValues);

export const admissionStatusValues = [
  "draft",
  "submitted",
  "under_review",
  "approved",
  "rejected",
] as const;
export type AdmissionStatus = (typeof admissionStatusValues)[number];
export const admissionStatusSchema = z.enum(admissionStatusValues);

export const promotionOutcomeValues = [
  "promoted",
  "repeated",
  "skipped",
  "error",
] as const;
export type PromotionOutcome = (typeof promotionOutcomeValues)[number];
export const promotionOutcomeSchema = z.enum(promotionOutcomeValues);

export const attendanceSessionStatusValues = [
  "draft",
  "finalized",
  "cancelled",
] as const;
export type AttendanceSessionStatus =
  (typeof attendanceSessionStatusValues)[number];
export const attendanceSessionStatusSchema = z.enum(
  attendanceSessionStatusValues,
);

export const attendanceStatusValues = [
  "present",
  "absent",
  "late",
  "excused",
] as const;
export type AttendanceStatus = (typeof attendanceStatusValues)[number];
export const attendanceStatusSchema = z.enum(attendanceStatusValues);

export const feeFrequencyValues = [
  "one_time",
  "monthly",
  "term",
  "annual",
] as const;
export type FeeFrequency = (typeof feeFrequencyValues)[number];
export const feeFrequencySchema = z.enum(feeFrequencyValues);

export const invoiceStatusValues = [
  "open",
  "partially_paid",
  "paid",
  "void",
] as const;
export type InvoiceStatus = (typeof invoiceStatusValues)[number];
export const invoiceStatusSchema = z.enum(invoiceStatusValues);

export const paymentMethodValues = ["cash", "bank", "mobile"] as const;
export type PaymentMethod = (typeof paymentMethodValues)[number];
export const paymentMethodSchema = z.enum(paymentMethodValues);

export const paymentStatusValues = [
  "recorded",
  "verified",
  "rejected",
  "voided",
] as const;
export type PaymentStatus = (typeof paymentStatusValues)[number];
export const paymentStatusSchema = z.enum(paymentStatusValues);

export const examStatusValues = [
  "draft",
  "marks_entry",
  "preview",
  "published",
] as const;
export type ExamStatus = (typeof examStatusValues)[number];
export const examStatusSchema = z.enum(examStatusValues);

export const markStatusValues = ["present", "absent", "withheld"] as const;
export type MarkStatus = (typeof markStatusValues)[number];
export const markStatusSchema = z.enum(markStatusValues);

export const exportStatusValues = [
  "processing",
  "ready",
  "failed",
  "expired",
] as const;
export type ExportStatus = (typeof exportStatusValues)[number];
export const exportStatusSchema = z.enum(exportStatusValues);

export const fileStatusValues = [
  "pending",
  "processing",
  "ready",
  "rejected",
  "quarantined",
] as const;
export type FileStatus = (typeof fileStatusValues)[number];
export const fileStatusSchema = z.enum(fileStatusValues);

export const fileKindValues = [
  "profile_photo",
  "admission_document",
  "teacher_document",
  "notice_attachment",
  "result_attachment",
  "other",
] as const;
export type FileKind = (typeof fileKindValues)[number];
export const fileKindSchema = z.enum(fileKindValues);

export const noticeStatusValues = [
  "draft",
  "scheduled",
  "published",
  "archived",
] as const;
export type NoticeStatus = (typeof noticeStatusValues)[number];
export const noticeStatusSchema = z.enum(noticeStatusValues);

export const noticeAudienceTypeValues = ["all", "roles", "classes"] as const;
export type NoticeAudienceType = (typeof noticeAudienceTypeValues)[number];
export const noticeAudienceTypeSchema = z.enum(noticeAudienceTypeValues);

export const dbEnumValues = {
  school_status: schoolStatusValues,
  user_status: userStatusValues,
  platform_role: platformRoleValues,
  role_key: roleKeyValues,
  membership_status: membershipStatusValues,
  gender: genderValues,
  person_status: personStatusValues,
  academic_year_status: academicYearStatusValues,
  enrollment_status: enrollmentStatusValues,
  admission_status: admissionStatusValues,
  promotion_outcome: promotionOutcomeValues,
  attendance_session_status: attendanceSessionStatusValues,
  attendance_status: attendanceStatusValues,
  fee_frequency: feeFrequencyValues,
  invoice_status: invoiceStatusValues,
  payment_method: paymentMethodValues,
  payment_status: paymentStatusValues,
  exam_status: examStatusValues,
  mark_status: markStatusValues,
  export_status: exportStatusValues,
  file_status: fileStatusValues,
  file_kind: fileKindValues,
  notice_status: noticeStatusValues,
  notice_audience_type: noticeAudienceTypeValues,
} as const;

export type DbEnumName = keyof typeof dbEnumValues;
