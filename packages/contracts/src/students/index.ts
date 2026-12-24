import { z } from "zod";
import { IsoDateSchema } from "../academics/index.js";
import { EmailSchema } from "../auth/index.js";
import {
  enrollmentStatusSchema,
  genderSchema,
  personStatusSchema,
} from "../enums/index.js";
import { PageQuerySchema, paginatedSchema } from "../pagination/index.js";

/**
 * Student, guardian and enrollment contracts (P8-01/P8-03, 05_Schema §3.4,
 * US-020/US-021, Business Spec §7.3 "Student Management"). Every request
 * schema is a strict object — `schoolId` is never accepted from client input
 * (S-03) and every list follows the shared pagination contract (TRD §3.5).
 */

// ---------------------------------------------------------------------------
// Shared field validators
// ---------------------------------------------------------------------------

export const FULL_NAME_MIN_LENGTH = 1;
export const FULL_NAME_MAX_LENGTH = 150;

/** Student/guardian/teacher names (trimmed, 1–150 chars — DB CHECK). */
export const FullNameSchema = z
  .string()
  .trim()
  .min(FULL_NAME_MIN_LENGTH, "Enter a name.")
  .max(FULL_NAME_MAX_LENGTH, "Use at most 150 characters.");

export const PHONE_MIN_LENGTH = 4;
export const PHONE_MAX_LENGTH = 24;

/** Loose phone format (digits, spaces and the usual +()- punctuation). */
export const PhoneSchema = z
  .string()
  .trim()
  .min(PHONE_MIN_LENGTH, "Enter a valid phone number.")
  .max(PHONE_MAX_LENGTH, "Use at most 24 characters.")
  .regex(
    /^[0-9+()\-\s]+$/,
    "Use digits, spaces and + ( ) - only (e.g. 01700000000).",
  );

export const ADDRESS_MAX_LENGTH = 300;
export const AddressSchema = z
  .string()
  .trim()
  .max(ADDRESS_MAX_LENGTH, "Use at most 300 characters.");

export const RELATION_MAX_LENGTH = 40;
export const RelationSchema = z
  .string()
  .trim()
  .min(1, "Enter the relationship.")
  .max(RELATION_MAX_LENGTH, "Use at most 40 characters.");

export const STUDENT_CODE_MIN_LENGTH = 2;
export const STUDENT_CODE_MAX_LENGTH = 40;

/** Manual student-code override (D-9): letters, digits, dot, dash, slash. */
export const StudentCodeSchema = z
  .string()
  .trim()
  .min(STUDENT_CODE_MIN_LENGTH, "Enter a student ID.")
  .max(STUDENT_CODE_MAX_LENGTH, "Use at most 40 characters.")
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._/-]*$/,
    "Use letters, digits, dot, dash or slash (no spaces).",
  );

export const ROLL_NO_MIN = 1;
export const ROLL_NO_MAX = 100000;

// ---------------------------------------------------------------------------
// Guardians & enrollments (read shapes)
// ---------------------------------------------------------------------------

export const StudentGuardianSchema = z.strictObject({
  guardianId: z.string().uuid(),
  fullName: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  relation: z.string(),
  isPrimary: z.boolean(),
});
export type StudentGuardian = z.infer<typeof StudentGuardianSchema>;

export const EnrollmentSummarySchema = z.strictObject({
  enrollmentId: z.string().uuid(),
  academicYearId: z.string().uuid(),
  academicYearName: z.string(),
  classId: z.string().uuid(),
  className: z.string(),
  sectionId: z.string().uuid().nullable(),
  sectionName: z.string().nullable(),
  rollNo: z.number().int().nullable(),
  status: enrollmentStatusSchema,
  startedOn: z.string().nullable(),
  endedOn: z.string().nullable(),
  promotedFromEnrollmentId: z.string().uuid().nullable(),
});
export type EnrollmentSummary = z.infer<typeof EnrollmentSummarySchema>;

export const EnrollmentListSchema = z.strictObject({
  items: z.array(EnrollmentSummarySchema),
});
export type EnrollmentList = z.infer<typeof EnrollmentListSchema>;

// ---------------------------------------------------------------------------
// Students (05_Schema §3.4; soft-delete via deactivate, never hard delete)
// ---------------------------------------------------------------------------

export const StudentSchema = z.strictObject({
  id: z.string().uuid(),
  studentCode: z.string(),
  fullName: z.string(),
  dateOfBirth: z.string().nullable(),
  gender: genderSchema,
  phone: z.string().nullable(),
  address: z.string().nullable(),
  status: personStatusSchema,
  admittedOn: z.string().nullable(),
  photoFileId: z.string().uuid().nullable(),
  version: z.number().int().min(1),
  guardians: z.array(StudentGuardianSchema),
  currentEnrollment: EnrollmentSummarySchema.nullable(),
  createdAt: z.string(),
});
export type Student = z.infer<typeof StudentSchema>;

export const StudentListItemSchema = z.strictObject({
  id: z.string().uuid(),
  studentCode: z.string(),
  fullName: z.string(),
  gender: genderSchema,
  dateOfBirth: z.string().nullable(),
  status: personStatusSchema,
  admittedOn: z.string().nullable(),
  photoFileId: z.string().uuid().nullable(),
  academicYearId: z.string().uuid().nullable(),
  className: z.string().nullable(),
  sectionId: z.string().uuid().nullable(),
  sectionName: z.string().nullable(),
  rollNo: z.number().int().nullable(),
  guardianName: z.string().nullable(),
  guardianPhone: z.string().nullable(),
});
export type StudentListItem = z.infer<typeof StudentListItemSchema>;

export const StudentListSchema = paginatedSchema(StudentListItemSchema);
export type StudentList = z.infer<typeof StudentListSchema>;

export const STUDENT_SORT_FIELDS = [
  "fullName",
  "studentCode",
  "admittedOn",
  "createdAt",
] as const;
export type StudentSortField = (typeof STUDENT_SORT_FIELDS)[number];

export const StudentListQuerySchema = PageQuerySchema(
  STUDENT_SORT_FIELDS,
).extend({
  academicYearId: z.string().uuid().optional(),
  classId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
  status: personStatusSchema.optional(),
});
export type StudentListQuery = z.infer<typeof StudentListQuerySchema>;

/** A guardian supplied inline with the student (created together). */
export const NewGuardianSchema = z.strictObject({
  fullName: FullNameSchema,
  phone: PhoneSchema.optional(),
  email: EmailSchema.optional(),
  address: AddressSchema.optional(),
  relation: RelationSchema,
  isPrimary: z.boolean().optional(),
});
export type NewGuardianInput = z.infer<typeof NewGuardianSchema>;

export const MAX_GUARDIANS_PER_STUDENT = 6;

export const StudentEnrollmentInputSchema = z.strictObject({
  academicYearId: z.string().uuid(),
  classId: z.string().uuid(),
  sectionId: z.string().uuid().optional(),
  rollNo: z.number().int().min(ROLL_NO_MIN).max(ROLL_NO_MAX).optional(),
  startedOn: IsoDateSchema.optional(),
});
export type StudentEnrollmentInput = z.infer<
  typeof StudentEnrollmentInputSchema
>;

export const CreateStudentSchema = z.strictObject({
  fullName: FullNameSchema,
  dateOfBirth: IsoDateSchema.optional(),
  gender: genderSchema.optional(),
  phone: PhoneSchema.optional(),
  address: AddressSchema.optional(),
  admittedOn: IsoDateSchema.optional(),
  /** Manual override of the generated code (D-9; duplicate-checked). */
  studentCode: StudentCodeSchema.optional(),
  /** Explicit confirmation of a duplicate-suspect warning (US-020). */
  confirmDuplicate: z.boolean().optional(),
  guardians: z
    .array(NewGuardianSchema)
    .max(MAX_GUARDIANS_PER_STUDENT)
    .optional(),
  enrollment: StudentEnrollmentInputSchema.optional(),
});
export type CreateStudentInput = z.infer<typeof CreateStudentSchema>;

/** A guardian entry in an update: existing (`guardianId`) or new fields. */
export const UpdateGuardianSchema = z.strictObject({
  guardianId: z.string().uuid().optional(),
  fullName: FullNameSchema.optional(),
  phone: PhoneSchema.nullable().optional(),
  email: EmailSchema.nullable().optional(),
  address: AddressSchema.nullable().optional(),
  relation: RelationSchema,
  isPrimary: z.boolean().optional(),
});
export type UpdateGuardianInput = z.infer<typeof UpdateGuardianSchema>;

export const UpdateStudentSchema = z
  .strictObject({
    version: z.number().int().min(1),
    fullName: FullNameSchema.optional(),
    dateOfBirth: IsoDateSchema.nullable().optional(),
    gender: genderSchema.optional(),
    phone: PhoneSchema.nullable().optional(),
    address: AddressSchema.nullable().optional(),
    admittedOn: IsoDateSchema.nullable().optional(),
    /** Full replacement of the guardian links when present. */
    guardians: z
      .array(UpdateGuardianSchema)
      .max(MAX_GUARDIANS_PER_STUDENT)
      .optional(),
  })
  .refine(
    (value) =>
      value.fullName !== undefined ||
      value.dateOfBirth !== undefined ||
      value.gender !== undefined ||
      value.phone !== undefined ||
      value.address !== undefined ||
      value.admittedOn !== undefined ||
      value.guardians !== undefined,
    { message: "Nothing to update." },
  );
export type UpdateStudentInput = z.infer<typeof UpdateStudentSchema>;

// ---------------------------------------------------------------------------
// Duplicate-suspect detection (US-020: same name + DOB + guardian phone)
// ---------------------------------------------------------------------------

export const DuplicateSuspectSchema = z.strictObject({
  id: z.string().uuid(),
  studentCode: z.string(),
  fullName: z.string(),
  dateOfBirth: z.string().nullable(),
  guardianPhone: z.string().nullable(),
});
export type DuplicateSuspect = z.infer<typeof DuplicateSuspectSchema>;

export const DuplicateSuspectListSchema = z.strictObject({
  items: z.array(DuplicateSuspectSchema),
});
export type DuplicateSuspectList = z.infer<typeof DuplicateSuspectListSchema>;

export const DuplicateSuspectQuerySchema = z
  .strictObject({
    fullName: FullNameSchema,
    dateOfBirth: IsoDateSchema.optional(),
    guardianPhone: PhoneSchema.optional(),
  })
  .refine(
    (value) =>
      value.dateOfBirth !== undefined || value.guardianPhone !== undefined,
    { message: "Provide a date of birth or a guardian phone to compare." },
  );
export type DuplicateSuspectQuery = z.infer<typeof DuplicateSuspectQuerySchema>;

// ---------------------------------------------------------------------------
// Photo link (P8-04: links an already uploaded, ready file to the student)
// ---------------------------------------------------------------------------

export const StudentPhotoSchema = z.strictObject({
  fileId: z.string().uuid(),
});
export type StudentPhotoInput = z.infer<typeof StudentPhotoSchema>;
