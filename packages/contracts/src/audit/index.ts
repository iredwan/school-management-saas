import { z } from "zod";

/**
 * Audit log viewer contracts (P12-04, AppFlow §5.11 `/app/audit-logs`,
 * US-062). Read-only, cursor feed with server-side filters. Sensitive access
 * itself is audited.
 */

export const AUDIT_DEFAULT_LIMIT = 20;
export const AUDIT_MAX_LIMIT = 50;

export const AuditLogItemSchema = z.strictObject({
  id: z.string().uuid(),
  action: z.string(),
  actorUserId: z.string().uuid().nullable(),
  actorName: z.string().nullable(),
  actorRole: z.string().nullable(),
  targetType: z.string().nullable(),
  targetId: z.string().uuid().nullable(),
  summary: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
});
export type AuditLogItem = z.infer<typeof AuditLogItemSchema>;

export const AuditLogFeedSchema = z.strictObject({
  items: z.array(AuditLogItemSchema),
  nextCursor: z.string().nullable(),
});
export type AuditLogFeed = z.infer<typeof AuditLogFeedSchema>;

export const AuditLogQuerySchema = z.strictObject({
  cursor: z.string().trim().min(1).max(2048).optional(),
  limit: z.preprocess(
    (value) =>
      value === undefined || value === "" ? undefined : Number(value),
    z.number().int().min(1).max(AUDIT_MAX_LIMIT).default(AUDIT_DEFAULT_LIMIT),
  ),
  actorUserId: z.string().uuid().optional(),
  /** Matches the action exactly or as a dotted prefix (`payment` → all payment.*). */
  action: z.string().trim().min(1).max(100).optional(),
  targetType: z.string().trim().min(1).max(50).optional(),
  from: z
    .string()
    .trim()
    .min(1)
    .refine((value) => !Number.isNaN(Date.parse(value)), {
      message: "Enter a valid date and time.",
    })
    .optional(),
  to: z
    .string()
    .trim()
    .min(1)
    .refine((value) => !Number.isNaN(Date.parse(value)), {
      message: "Enter a valid date and time.",
    })
    .optional(),
});
export type AuditLogQuery = z.infer<typeof AuditLogQuerySchema>;
