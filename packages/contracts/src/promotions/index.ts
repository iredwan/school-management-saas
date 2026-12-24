import { z } from "zod";
import { promotionOutcomeSchema } from "../enums/index.js";

/**
 * Year-end promotion contracts (P8-07, 05_Schema §3.5, US-024, AppFlow §5.4).
 * Preview is read-only; execute runs in ONE transaction and is idempotent per
 * `Idempotency-Key` (a repeat with the same key replays the stored result and
 * creates no duplicates).
 */

export const PromotionPlacementSchema = z.strictObject({
  fromAcademicYearId: z.string().uuid(),
  fromClassId: z.string().uuid(),
  fromSectionId: z.string().uuid().optional(),
  toAcademicYearId: z.string().uuid(),
  toClassId: z.string().uuid(),
  toSectionId: z.string().uuid().optional(),
});
export type PromotionPlacement = z.infer<typeof PromotionPlacementSchema>;

export const PromotionStudentDecisionSchema = z.strictObject({
  studentId: z.string().uuid(),
  /** True keeps the student in the same class in the target year (repeated). */
  repeat: z.boolean(),
});
export type PromotionStudentDecision = z.infer<
  typeof PromotionStudentDecisionSchema
>;

export const PromotionRequestSchema = z.strictObject({
  fromAcademicYearId: z.string().uuid(),
  fromClassId: z.string().uuid(),
  fromSectionId: z.string().uuid().optional(),
  toAcademicYearId: z.string().uuid(),
  toClassId: z.string().uuid(),
  toSectionId: z.string().uuid().optional(),
  /** Per-student repeat overrides from the preview table. */
  decisions: z.array(PromotionStudentDecisionSchema).max(1000).optional(),
});
export type PromotionRequestInput = z.infer<typeof PromotionRequestSchema>;

export const PromotionPreviewItemSchema = z.strictObject({
  studentId: z.string().uuid(),
  studentCode: z.string(),
  fullName: z.string(),
  fromEnrollmentId: z.string().uuid(),
  currentRollNo: z.number().int().nullable(),
  outcome: promotionOutcomeSchema,
  message: z.string().nullable(),
  toEnrollmentTargetId: z.string().uuid().nullable(),
  toClassId: z.string().uuid().nullable(),
  toSectionId: z.string().uuid().nullable(),
  toRollNo: z.number().int().nullable(),
});
export type PromotionPreviewItem = z.infer<typeof PromotionPreviewItemSchema>;

export const PromotionCountsSchema = z.strictObject({
  promoted: z.number().int().min(0),
  repeated: z.number().int().min(0),
  skipped: z.number().int().min(0),
  error: z.number().int().min(0),
});
export type PromotionCounts = z.infer<typeof PromotionCountsSchema>;

export const PromotionPreviewSchema = z.strictObject({
  items: z.array(PromotionPreviewItemSchema),
  counts: PromotionCountsSchema,
});
export type PromotionPreview = z.infer<typeof PromotionPreviewSchema>;

export const PromotionResultItemSchema = z.strictObject({
  studentId: z.string().uuid(),
  studentCode: z.string(),
  fullName: z.string(),
  outcome: promotionOutcomeSchema,
  message: z.string().nullable(),
  fromEnrollmentId: z.string().uuid(),
  toEnrollmentId: z.string().uuid().nullable(),
});
export type PromotionResultItem = z.infer<typeof PromotionResultItemSchema>;

export const PromotionExecuteResultSchema = z.strictObject({
  runId: z.string().uuid(),
  executedAt: z.string(),
  counts: PromotionCountsSchema,
  items: z.array(PromotionResultItemSchema),
});
export type PromotionExecuteResult = z.infer<
  typeof PromotionExecuteResultSchema
>;
