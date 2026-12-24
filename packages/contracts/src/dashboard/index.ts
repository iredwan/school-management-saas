import { z } from "zod";

/**
 * Dashboard contracts (P12-03, AppFlow §5.1, US-061). The summary is an
 * aggregate, role-aware snapshot: cards the caller may not see are `null`
 * (finance numbers never leave the API for teachers).
 */

export const DashboardAttendanceTodaySchema = z.strictObject({
  date: z.string(),
  sessions: z.number().int().min(0),
  total: z.number().int().min(0),
  present: z.number().int().min(0),
  absent: z.number().int().min(0),
  late: z.number().int().min(0),
  excused: z.number().int().min(0),
  /** (present + late) / total as a 2-decimal string; null when no records. */
  percentage: z.string().nullable(),
});
export type DashboardAttendanceToday = z.infer<
  typeof DashboardAttendanceTodaySchema
>;

export const DashboardFinanceSchema = z.strictObject({
  outstandingTotal: z.string(),
  unverifiedPayments: z.number().int().min(0),
});
export type DashboardFinance = z.infer<typeof DashboardFinanceSchema>;

export const DashboardUpcomingExamSchema = z.strictObject({
  id: z.string().uuid(),
  name: z.string(),
  classId: z.string().uuid(),
  className: z.string(),
  startsOn: z.string(),
  status: z.string(),
});
export type DashboardUpcomingExam = z.infer<typeof DashboardUpcomingExamSchema>;

export const DashboardSummarySchema = z.strictObject({
  studentsActive: z.number().int().min(0).nullable(),
  attendanceToday: DashboardAttendanceTodaySchema.nullable(),
  finance: DashboardFinanceSchema.nullable(),
  upcomingExams: z.array(DashboardUpcomingExamSchema).nullable(),
});
export type DashboardSummary = z.infer<typeof DashboardSummarySchema>;

export const DashboardActivityQuerySchema = z.strictObject({
  cursor: z.string().trim().min(1).max(2048).optional(),
  limit: z.preprocess(
    (value) =>
      value === undefined || value === "" ? undefined : Number(value),
    z.number().int().min(1).max(50).default(20),
  ),
});
export type DashboardActivityQuery = z.infer<
  typeof DashboardActivityQuerySchema
>;

export const DashboardActivityItemSchema = z.strictObject({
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
export type DashboardActivityItem = z.infer<typeof DashboardActivityItemSchema>;

export const DashboardActivitySchema = z.strictObject({
  items: z.array(DashboardActivityItemSchema),
  nextCursor: z.string().nullable(),
});
export type DashboardActivity = z.infer<typeof DashboardActivitySchema>;
