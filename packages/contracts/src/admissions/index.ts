import { z } from "zod";
import { IsoDateSchema } from "../academics/index.js";
import { EmailSchema } from "../auth/index.js";
import { admissionStatusSchema, genderSchema } from "../enums/index.js";
import { PageQuerySchema, paginatedSchema } from "../pagination/index.js";
import {
  FullNameSchema,
  PhoneSchema,
  ROLL_NO_MAX,
  ROLL_NO_MIN,
} from "../students/index.js";

/**
 * Admission application contracts (P8-06, 05_Schema §3.5, US-023, AppFlow
 * §5.4). Status machine: draft → submitted → under_review → approved|rejected
 * (illegal transitions answer 409). Strict objects; the tenant is derived from
 * the session (S-03).
 */

export const APPLICATION_NO_MAX_LENGTH = 40;

/** `YYYY-NNNN`-style application number (generated via number_sequences). */
export const ApplicationSchema = z.strictObject({
  id: z.string().uuid(),
  applicationNo: z.string(),
  applicantName: z.string(),
  dateOfBirth: z.string().nullable(),
  gender: genderSchema,
  guardianName: z.string(),
  guardianPhone: z.string(),
  guardianEmail: z.string().nullable(),
  previousSchool: z.string().nullable(),
  targetAcademicYearId: z.string().uuid(),
  targetAcademicYearName: z.string(),
  targetClassId: z.string().uuid(),
  targetClassName: z.string(),
  targetSectionId: z.string().uuid().nullable(),
  targetSectionName: z.string().nullable(),
  status: admissionStatusSchema,
  submittedAt: z.string().nullable(),
  reviewedAt: z.string().nullable(),
  decisionNote: z.string().nullable(),
  studentId: z.string().uuid().nullable(),
  version: z.number().int().min(1),
  createdAt: z.string(),
});
export type AdmissionApplication = z.infer<typeof ApplicationSchema>;

export const AdmissionListSchema = paginatedSchema(ApplicationSchema);
export type AdmissionList = z.infer<typeof AdmissionListSchema>;

export const ADMISSION_SORT_FIELDS = [
  "createdAt",
  "applicationNo",
  "applicantName",
  "status",
  "submittedAt",
] as const;
export type AdmissionSortField = (typeof ADMISSION_SORT_FIELDS)[number];

export const AdmissionListQuerySchema = PageQuerySchema(
  ADMISSION_SORT_FIELDS,
).extend({
  status: admissionStatusSchema.optional(),
  targetAcademicYearId: z.string().uuid().optional(),
  targetClassId: z.string().uuid().optional(),
});
export type AdmissionListQuery = z.infer<typeof AdmissionListQuerySchema>;

export const PreviousSchoolSchema = z
  .string()
  .trim()
  .max(150, "Use at most 150 characters.");

export const CreateAdmissionSchema = z.strictObject({
  applicantName: FullNameSchema,
  dateOfBirth: IsoDateSchema.optional(),
  gender: genderSchema.optional(),
  guardianName: FullNameSchema,
  guardianPhone: PhoneSchema,
  guardianEmail: EmailSchema.optional(),
  previousSchool: PreviousSchoolSchema.optional(),
  targetAcademicYearId: z.string().uuid(),
  targetClassId: z.string().uuid(),
  targetSectionId: z.string().uuid().optional(),
});
export type CreateAdmissionInput = z.infer<typeof CreateAdmissionSchema>;

export const UpdateAdmissionSchema = z
  .strictObject({
    version: z.number().int().min(1),
    applicantName: FullNameSchema.optional(),
    dateOfBirth: IsoDateSchema.nullable().optional(),
    gender: genderSchema.optional(),
    guardianName: FullNameSchema.optional(),
    guardianPhone: PhoneSchema.optional(),
    guardianEmail: EmailSchema.nullable().optional(),
    previousSchool: PreviousSchoolSchema.nullable().optional(),
    targetAcademicYearId: z.string().uuid().optional(),
    targetClassId: z.string().uuid().optional(),
    targetSectionId: z.string().uuid().nullable().optional(),
  })
  .refine(
    (value) =>
      value.applicantName !== undefined ||
      value.dateOfBirth !== undefined ||
      value.gender !== undefined ||
      value.guardianName !== undefined ||
      value.guardianPhone !== undefined ||
      value.guardianEmail !== undefined ||
      value.previousSchool !== undefined ||
      value.targetAcademicYearId !== undefined ||
      value.targetClassId !== undefined ||
      value.targetSectionId !== undefined,
    { message: "Nothing to update." },
  );
export type UpdateAdmissionInput = z.infer<typeof UpdateAdmissionSchema>;

export const DECISION_NOTE_MIN_LENGTH = 3;
export const DECISION_NOTE_MAX_LENGTH = 500;

/** Placement overrides supplied when approving (AppFlow §5.4 approve dialog). */
export const ApprovalPlacementSchema = z.strictObject({
  academicYearId: z.string().uuid().optional(),
  classId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
  rollNo: z.number().int().min(ROLL_NO_MIN).max(ROLL_NO_MAX).optional(),
});
export type ApprovalPlacement = z.infer<typeof ApprovalPlacementSchema>;

/**
 * `POST /admissions/:id/transition` — the target state. `rejected` requires a
 * decision note; `approved` optionally overrides the placement and creates the
 * student + first enrollment in one transaction.
 */
export const AdmissionTransitionSchema = z.strictObject({
  to: admissionStatusSchema,
  decisionNote: z
    .string()
    .trim()
    .min(DECISION_NOTE_MIN_LENGTH, "Explain the decision.")
    .max(DECISION_NOTE_MAX_LENGTH, "Use at most 500 characters.")
    .optional(),
  placement: ApprovalPlacementSchema.optional(),
});
export type AdmissionTransitionInput = z.infer<
  typeof AdmissionTransitionSchema
>;

/** Allowed transitions (US-023): anything else answers 409. */
export const ADMISSION_TRANSITIONS: Readonly<
  Record<string, readonly string[]>
> = {
  draft: ["submitted"],
  submitted: ["under_review"],
  under_review: ["approved", "rejected"],
  approved: [],
  rejected: [],
};
