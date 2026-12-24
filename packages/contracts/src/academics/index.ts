import { z } from "zod";
import { academicYearStatusSchema } from "../enums/index.js";
import { PageQuerySchema, paginatedSchema } from "../pagination/index.js";

/**
 * Academic structure contracts (P7-01/P7-02, 05_Schema §3.3, Business Spec
 * §7.2 "Class, Section, Subject", US-010). Every request schema is a strict
 * object — `schoolId` is never accepted from client input (S-03) — and every
 * list follows the shared pagination contract (TRD §3.5).
 */

// ---------------------------------------------------------------------------
// Shared field validators
// ---------------------------------------------------------------------------

export const ACADEMIC_NAME_MIN_LENGTH = 1;
export const ACADEMIC_NAME_MAX_LENGTH = 120;

/** Names for years/classes/sections/subjects (trimmed, 1–120 chars). */
export const AcademicNameSchema = z
  .string()
  .trim()
  .min(ACADEMIC_NAME_MIN_LENGTH, "Enter a name.")
  .max(ACADEMIC_NAME_MAX_LENGTH, "Use at most 120 characters.");

export const CODE_MIN_LENGTH = 1;
export const CODE_MAX_LENGTH = 32;

/** Short school-scoped code (`C1`, `MATH`, `6-A`); no spaces. */
export const AcademicCodeSchema = z
  .string()
  .trim()
  .min(CODE_MIN_LENGTH, "Enter a code.")
  .max(CODE_MAX_LENGTH, "Use at most 32 characters.")
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
    "Use letters, digits, dot, dash or underscore (no spaces).",
  );

/** Calendar date as `YYYY-MM-DD` (business dates travel as strings). */
export const IsoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the YYYY-MM-DD date format.")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return (
      !Number.isNaN(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === value
    );
  }, "Enter a valid calendar date.");

/** Query-string boolean (`?isActive=true`), strict about the value. */
export const QueryBooleanSchema = z.preprocess(
  (value) => (value === "true" ? true : value === "false" ? false : value),
  z.boolean(),
);

export const SECTION_CAPACITY_MIN = 1;
export const SECTION_CAPACITY_MAX = 500;

// ---------------------------------------------------------------------------
// Academic years (05_Schema §3.3: one current year, no overlapping ranges)
// ---------------------------------------------------------------------------

export const AcademicYearSchema = z.strictObject({
  id: z.string().uuid(),
  name: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  status: academicYearStatusSchema,
  isCurrent: z.boolean(),
  /**
   * True when a hard delete would be refused (the current year, or any row
   * some record still points at). The UI hides Delete and explains why.
   */
  isReferenced: z.boolean(),
});
export type AcademicYear = z.infer<typeof AcademicYearSchema>;

export const AcademicYearListSchema = paginatedSchema(AcademicYearSchema);
export type AcademicYearList = z.infer<typeof AcademicYearListSchema>;

export const ACADEMIC_YEAR_SORT_FIELDS = [
  "name",
  "startsOn",
  "endsOn",
  "status",
  "createdAt",
] as const;
export type AcademicYearSortField = (typeof ACADEMIC_YEAR_SORT_FIELDS)[number];

export const AcademicYearListQuerySchema = PageQuerySchema(
  ACADEMIC_YEAR_SORT_FIELDS,
).extend({
  status: academicYearStatusSchema.optional(),
  isCurrent: QueryBooleanSchema.optional(),
});
export type AcademicYearListQuery = z.infer<typeof AcademicYearListQuerySchema>;

export const CreateAcademicYearSchema = z
  .strictObject({
    name: AcademicNameSchema,
    startsOn: IsoDateSchema,
    endsOn: IsoDateSchema,
  })
  .refine((value) => value.startsOn < value.endsOn, {
    message: "The start date must be before the end date.",
    path: ["endsOn"],
  });
export type CreateAcademicYearInput = z.infer<typeof CreateAcademicYearSchema>;

export const UpdateAcademicYearSchema = z
  .strictObject({
    name: AcademicNameSchema.optional(),
    startsOn: IsoDateSchema.optional(),
    endsOn: IsoDateSchema.optional(),
    status: academicYearStatusSchema.optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.startsOn !== undefined ||
      value.endsOn !== undefined ||
      value.status !== undefined,
    { message: "Nothing to update." },
  );
export type UpdateAcademicYearInput = z.infer<typeof UpdateAcademicYearSchema>;

// ---------------------------------------------------------------------------
// Classes
// ---------------------------------------------------------------------------

export const ClassSchema = z.strictObject({
  id: z.string().uuid(),
  name: z.string(),
  code: z.string(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
  /** True while sections or subject links exist — deactivate instead. */
  isReferenced: z.boolean(),
});
export type Class = z.infer<typeof ClassSchema>;

export const ClassListSchema = paginatedSchema(ClassSchema);
export type ClassList = z.infer<typeof ClassListSchema>;

export const CLASS_SORT_FIELDS = [
  "name",
  "code",
  "sortOrder",
  "createdAt",
] as const;
export type ClassSortField = (typeof CLASS_SORT_FIELDS)[number];

export const ClassListQuerySchema = PageQuerySchema(CLASS_SORT_FIELDS).extend({
  isActive: QueryBooleanSchema.optional(),
});
export type ClassListQuery = z.infer<typeof ClassListQuerySchema>;

export const SORT_ORDER_MIN = 0;
export const SORT_ORDER_MAX = 1000;

export const CreateClassSchema = z.strictObject({
  name: AcademicNameSchema,
  code: AcademicCodeSchema,
  sortOrder: z
    .number()
    .int()
    .min(SORT_ORDER_MIN)
    .max(SORT_ORDER_MAX)
    .optional(),
});
export type CreateClassInput = z.infer<typeof CreateClassSchema>;

export const UpdateClassSchema = z
  .strictObject({
    name: AcademicNameSchema.optional(),
    code: AcademicCodeSchema.optional(),
    sortOrder: z
      .number()
      .int()
      .min(SORT_ORDER_MIN)
      .max(SORT_ORDER_MAX)
      .optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.code !== undefined ||
      value.sortOrder !== undefined ||
      value.isActive !== undefined,
    { message: "Nothing to update." },
  );
export type UpdateClassInput = z.infer<typeof UpdateClassSchema>;

// ---------------------------------------------------------------------------
// Sections (a section always belongs to a class of the same school)
// ---------------------------------------------------------------------------

export const SectionSchema = z.strictObject({
  id: z.string().uuid(),
  classId: z.string().uuid(),
  className: z.string(),
  name: z.string(),
  capacity: z.number().int().nullable(),
  isActive: z.boolean(),
  /** True while any record (enrollment, attendance…) points at the section. */
  isReferenced: z.boolean(),
});
export type Section = z.infer<typeof SectionSchema>;

export const SectionListSchema = paginatedSchema(SectionSchema);
export type SectionList = z.infer<typeof SectionListSchema>;

export const SECTION_SORT_FIELDS = ["name", "capacity", "createdAt"] as const;
export type SectionSortField = (typeof SECTION_SORT_FIELDS)[number];

export const SectionListQuerySchema = PageQuerySchema(
  SECTION_SORT_FIELDS,
).extend({
  classId: z.string().uuid().optional(),
  isActive: QueryBooleanSchema.optional(),
});
export type SectionListQuery = z.infer<typeof SectionListQuerySchema>;

const SectionCapacitySchema = z
  .number()
  .int()
  .min(SECTION_CAPACITY_MIN)
  .max(SECTION_CAPACITY_MAX);

export const CreateSectionSchema = z.strictObject({
  classId: z.string().uuid(),
  name: AcademicNameSchema,
  capacity: SectionCapacitySchema.nullable().optional(),
});
export type CreateSectionInput = z.infer<typeof CreateSectionSchema>;

export const UpdateSectionSchema = z
  .strictObject({
    name: AcademicNameSchema.optional(),
    capacity: SectionCapacitySchema.nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.capacity !== undefined ||
      value.isActive !== undefined,
    { message: "Nothing to update." },
  );
export type UpdateSectionInput = z.infer<typeof UpdateSectionSchema>;

// ---------------------------------------------------------------------------
// Subjects
// ---------------------------------------------------------------------------

export const SubjectSchema = z.strictObject({
  id: z.string().uuid(),
  name: z.string(),
  code: z.string(),
  isActive: z.boolean(),
  /** True while the subject is linked to a class — deactivate instead. */
  isReferenced: z.boolean(),
});
export type Subject = z.infer<typeof SubjectSchema>;

export const SubjectListSchema = paginatedSchema(SubjectSchema);
export type SubjectList = z.infer<typeof SubjectListSchema>;

export const SUBJECT_SORT_FIELDS = ["name", "code", "createdAt"] as const;
export type SubjectSortField = (typeof SUBJECT_SORT_FIELDS)[number];

export const SubjectListQuerySchema = PageQuerySchema(
  SUBJECT_SORT_FIELDS,
).extend({
  isActive: QueryBooleanSchema.optional(),
});
export type SubjectListQuery = z.infer<typeof SubjectListQuerySchema>;

export const CreateSubjectSchema = z.strictObject({
  name: AcademicNameSchema,
  code: AcademicCodeSchema,
});
export type CreateSubjectInput = z.infer<typeof CreateSubjectSchema>;

export const UpdateSubjectSchema = z
  .strictObject({
    name: AcademicNameSchema.optional(),
    code: AcademicCodeSchema.optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.code !== undefined ||
      value.isActive !== undefined,
    { message: "Nothing to update." },
  );
export type UpdateSubjectInput = z.infer<typeof UpdateSubjectSchema>;

// ---------------------------------------------------------------------------
// Class ↔ subject mapping (05_Schema §3.3 class_subjects)
// ---------------------------------------------------------------------------

/** `GET /classes/:id/subjects` — the subjects assigned to one class. */
export const ClassSubjectListSchema = z.strictObject({
  items: z.array(SubjectSchema),
});
export type ClassSubjectList = z.infer<typeof ClassSubjectListSchema>;

/** `POST /classes/:id/subjects` — idempotent link (409 when already linked). */
export const AssignClassSubjectSchema = z.strictObject({
  subjectId: z.string().uuid(),
});
export type AssignClassSubjectInput = z.infer<typeof AssignClassSubjectSchema>;
