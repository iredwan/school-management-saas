import { z } from "zod";
import { roleKeySchema } from "../enums/index.js";
import type { NoticeAudienceType, NoticeStatus } from "../enums/index.js";
import {
  noticeAudienceTypeSchema,
  noticeStatusSchema,
} from "../enums/index.js";
import { PageQuerySchema, paginatedSchema } from "../pagination/index.js";

/**
 * Notices contracts (P12-02, 05_Schema §3.9, US-060, AppFlow §5.9).
 * Strict objects — `schoolId` is never accepted from client input (S-03).
 * Notice bodies are plain text / limited Markdown and are never rendered as
 * raw HTML (05_Schema §3.9).
 */

export type { NoticeAudienceType, NoticeStatus };
export { noticeAudienceTypeSchema, noticeStatusSchema };

export const NOTICE_TITLE_MAX = 200;
export const NOTICE_BODY_MAX = 20_000;
export const FEED_DEFAULT_LIMIT = 20;
export const FEED_MAX_LIMIT = 50;

const IsoDateTimeSchema = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !Number.isNaN(Date.parse(value)), {
    message: "Enter a valid date and time.",
  });

export const NoticeAttachmentSchema = z.strictObject({
  id: z.string().uuid(),
  originalName: z.string().nullable(),
  mimeType: z.string(),
  bytes: z.string(),
  createdAt: z.string(),
});
export type NoticeAttachment = z.infer<typeof NoticeAttachmentSchema>;

export const NoticeAudienceRoleTargetSchema = z.strictObject({
  id: z.string().uuid(),
  role: roleKeySchema,
});

export const NoticeAudienceClassTargetSchema = z.strictObject({
  id: z.string().uuid(),
  classId: z.string().uuid(),
  className: z.string(),
});

export const NoticeAudienceSchema = z.strictObject({
  roles: z.array(NoticeAudienceRoleTargetSchema),
  classes: z.array(NoticeAudienceClassTargetSchema),
});
export type NoticeAudience = z.infer<typeof NoticeAudienceSchema>;

export const NoticeSchema = z.strictObject({
  id: z.string().uuid(),
  title: z.string(),
  body: z.string(),
  status: noticeStatusSchema,
  audienceType: noticeAudienceTypeSchema,
  audience: NoticeAudienceSchema,
  publishAt: z.string().nullable(),
  publishedAt: z.string().nullable(),
  publishedByName: z.string().nullable(),
  expiresAt: z.string().nullable(),
  isPinned: z.boolean(),
  createdByName: z.string(),
  attachments: z.array(NoticeAttachmentSchema),
  /** The current user's read receipt (feed/list responses), if any. */
  readAt: z.string().nullable(),
  version: z.number().int().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Notice = z.infer<typeof NoticeSchema>;

export const NoticeListSchema = paginatedSchema(NoticeSchema);
export type NoticeList = z.infer<typeof NoticeListSchema>;

export const NoticeListQuerySchema = PageQuerySchema([
  "title",
  "status",
  "publishAt",
  "createdAt",
  "updatedAt",
] as const).extend({
  status: noticeStatusSchema.optional(),
  audienceType: noticeAudienceTypeSchema.optional(),
});
export type NoticeListQuery = z.infer<typeof NoticeListQuerySchema>;

const audienceShape = {
  audienceType: noticeAudienceTypeSchema.optional(),
  audienceRoles: z.array(roleKeySchema).max(3).optional(),
  audienceClassIds: z.array(z.string().uuid()).max(200).optional(),
};

/** Audience targets must match the declared audience type on both create and update. */
function checkAudienceTargets(
  value: {
    audienceType?: NoticeAudienceType | undefined;
    audienceRoles?: readonly string[] | undefined;
    audienceClassIds?: readonly string[] | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  if (value.audienceType === undefined) return;
  if (value.audienceType === "all") {
    if (
      (value.audienceRoles?.length ?? 0) > 0 ||
      (value.audienceClassIds?.length ?? 0) > 0
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["audienceType"],
        message: "An announcement for everyone cannot name roles or classes.",
      });
    }
    return;
  }
  if (
    value.audienceType === "roles" &&
    (value.audienceRoles?.length ?? 0) === 0
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["audienceRoles"],
      message: "Choose at least one role.",
    });
  }
  if (
    value.audienceType === "classes" &&
    (value.audienceClassIds?.length ?? 0) === 0
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["audienceClassIds"],
      message: "Choose at least one class.",
    });
  }
}

export const CreateNoticeSchema = z
  .strictObject({
    title: z
      .string()
      .trim()
      .min(1, "Enter a title.")
      .max(NOTICE_TITLE_MAX, "Use at most 200 characters."),
    body: z
      .string()
      .trim()
      .min(1, "Enter a message.")
      .max(NOTICE_BODY_MAX, "Use at most 20,000 characters."),
    audienceType: noticeAudienceTypeSchema.default("all"),
    audienceRoles: audienceShape.audienceRoles,
    audienceClassIds: audienceShape.audienceClassIds,
    publishAt: IsoDateTimeSchema.optional(),
    expiresAt: IsoDateTimeSchema.optional(),
    isPinned: z.boolean().optional(),
  })
  .superRefine(checkAudienceTargets);
export type CreateNoticeInput = z.infer<typeof CreateNoticeSchema>;

export const UpdateNoticeSchema = z
  .strictObject({
    version: z.number().int().min(1),
    title: z
      .string()
      .trim()
      .min(1, "Enter a title.")
      .max(NOTICE_TITLE_MAX, "Use at most 200 characters.")
      .optional(),
    body: z
      .string()
      .trim()
      .min(1, "Enter a message.")
      .max(NOTICE_BODY_MAX, "Use at most 20,000 characters.")
      .optional(),
    ...audienceShape,
    publishAt: IsoDateTimeSchema.nullable().optional(),
    expiresAt: IsoDateTimeSchema.nullable().optional(),
    isPinned: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    const keys = Object.keys(value).filter((key) => key !== "version");
    if (keys.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["version"],
        message: "Send at least one field to update.",
      });
    }
    checkAudienceTargets(value, ctx);
  });
export type UpdateNoticeInput = z.infer<typeof UpdateNoticeSchema>;

export const PublishNoticeSchema = z.strictObject({
  /** When set and in the future, the notice becomes `scheduled` instead. */
  publishAt: IsoDateTimeSchema.optional(),
});
export type PublishNoticeInput = z.infer<typeof PublishNoticeSchema>;

export const AttachNoticeFileSchema = z.strictObject({
  fileId: z.string().uuid(),
});
export type AttachNoticeFileInput = z.infer<typeof AttachNoticeFileSchema>;

export const NoticeFeedQuerySchema = z.strictObject({
  cursor: z.string().trim().min(1).max(2048).optional(),
  limit: z.preprocess(
    (value) =>
      value === undefined || value === "" ? undefined : Number(value),
    z.number().int().min(1).max(FEED_MAX_LIMIT).default(FEED_DEFAULT_LIMIT),
  ),
});
export type NoticeFeedQuery = z.infer<typeof NoticeFeedQuerySchema>;

export const NoticeFeedSchema = z.strictObject({
  items: z.array(NoticeSchema),
  nextCursor: z.string().nullable(),
});
export type NoticeFeed = z.infer<typeof NoticeFeedSchema>;

export const NoticeReadResultSchema = z.strictObject({
  noticeId: z.string().uuid(),
  readAt: z.string(),
});
export type NoticeReadResult = z.infer<typeof NoticeReadResultSchema>;
