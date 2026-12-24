import { z } from "zod";
import { IsoDateSchema } from "../academics/index.js";
import { EmailSchema } from "../auth/index.js";
import { FullNameSchema, PhoneSchema } from "../students/index.js";
import { PageQuerySchema, paginatedSchema } from "../pagination/index.js";

/**
 * Teacher profile and assignment contracts (P8-05, 05_Schema §3.4, US-022,
 * Business Spec §7.3 "Teacher Management"). Strict objects; `schoolId` is
 * never accepted from client input (S-03).
 */

export const EMPLOYEE_CODE_MIN_LENGTH = 1;
export const EMPLOYEE_CODE_MAX_LENGTH = 32;

/** School-scoped employee code (`EMP-001`); no spaces. */
export const EmployeeCodeSchema = z
  .string()
  .trim()
  .min(EMPLOYEE_CODE_MIN_LENGTH, "Enter an employee code.")
  .max(EMPLOYEE_CODE_MAX_LENGTH, "Use at most 32 characters.")
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._/-]*$/,
    "Use letters, digits, dot, dash or slash (no spaces).",
  );

/** Teachers are active or inactive only (05_Schema §1 person_status note). */
export const teacherStatusValues = ["active", "inactive"] as const;
export type TeacherStatus = (typeof teacherStatusValues)[number];
export const teacherStatusSchema = z.enum(teacherStatusValues);

export const TeacherSchema = z.strictObject({
  id: z.string().uuid(),
  employeeCode: z.string(),
  fullName: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  joinedOn: z.string().nullable(),
  status: teacherStatusSchema,
  userId: z.string().uuid().nullable(),
  photoFileId: z.string().uuid().nullable(),
  version: z.number().int().min(1),
  activeAssignments: z.number().int().min(0),
  createdAt: z.string(),
});
export type Teacher = z.infer<typeof TeacherSchema>;

export const TeacherListSchema = paginatedSchema(TeacherSchema);
export type TeacherList = z.infer<typeof TeacherListSchema>;

export const TEACHER_SORT_FIELDS = [
  "fullName",
  "employeeCode",
  "joinedOn",
  "createdAt",
] as const;
export type TeacherSortField = (typeof TEACHER_SORT_FIELDS)[number];

export const TeacherListQuerySchema = PageQuerySchema(
  TEACHER_SORT_FIELDS,
).extend({
  status: teacherStatusSchema.optional(),
  classId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
  subjectId: z.string().uuid().optional(),
  joinedFrom: IsoDateSchema.optional(),
  joinedTo: IsoDateSchema.optional(),
});
export type TeacherListQuery = z.infer<typeof TeacherListQuerySchema>;

export const CreateTeacherSchema = z.strictObject({
  employeeCode: EmployeeCodeSchema,
  fullName: FullNameSchema,
  phone: PhoneSchema.optional(),
  email: EmailSchema.optional(),
  joinedOn: IsoDateSchema.optional(),
  /** Optional link to an existing login account of this school (US-022). */
  userId: z.string().uuid().optional(),
});
export type CreateTeacherInput = z.infer<typeof CreateTeacherSchema>;

export const UpdateTeacherSchema = z
  .strictObject({
    version: z.number().int().min(1),
    employeeCode: EmployeeCodeSchema.optional(),
    fullName: FullNameSchema.optional(),
    phone: PhoneSchema.nullable().optional(),
    email: EmailSchema.nullable().optional(),
    joinedOn: IsoDateSchema.nullable().optional(),
    userId: z.string().uuid().nullable().optional(),
  })
  .refine(
    (value) =>
      value.employeeCode !== undefined ||
      value.fullName !== undefined ||
      value.phone !== undefined ||
      value.email !== undefined ||
      value.joinedOn !== undefined ||
      value.userId !== undefined,
    { message: "Nothing to update." },
  );
export type UpdateTeacherInput = z.infer<typeof UpdateTeacherSchema>;

// ---------------------------------------------------------------------------
// Assignments (05_Schema §3.4 teacher_assignments — class/section/subject)
// ---------------------------------------------------------------------------

export const TeacherAssignmentSchema = z.strictObject({
  id: z.string().uuid(),
  teacherId: z.string().uuid(),
  academicYearId: z.string().uuid(),
  academicYearName: z.string(),
  classId: z.string().uuid(),
  className: z.string(),
  sectionId: z.string().uuid().nullable(),
  sectionName: z.string().nullable(),
  subjectId: z.string().uuid().nullable(),
  subjectName: z.string().nullable(),
  isClassTeacher: z.boolean(),
  isActive: z.boolean(),
});
export type TeacherAssignment = z.infer<typeof TeacherAssignmentSchema>;

export const TeacherAssignmentListSchema = z.strictObject({
  items: z.array(TeacherAssignmentSchema),
});
export type TeacherAssignmentList = z.infer<typeof TeacherAssignmentListSchema>;

export const CreateTeacherAssignmentSchema = z.strictObject({
  academicYearId: z.string().uuid(),
  classId: z.string().uuid(),
  sectionId: z.string().uuid().optional(),
  subjectId: z.string().uuid().optional(),
  isClassTeacher: z.boolean().optional(),
});
export type CreateTeacherAssignmentInput = z.infer<
  typeof CreateTeacherAssignmentSchema
>;

/** P8-04: link an already uploaded, ready file to the teacher profile. */
export const TeacherPhotoSchema = z.strictObject({
  fileId: z.string().uuid(),
});
export type TeacherPhotoInput = z.infer<typeof TeacherPhotoSchema>;
