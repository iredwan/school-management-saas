import type { UserListQuery } from "@sms/contracts/users";

/** Centralised TanStack Query keys (TRD §4). */
export const queryKeys = {
  me: ["me"] as const,
  sessions: ["sessions"] as const,
  school: ["school"] as const,
  settings: ["settings"] as const,
  invitations: ["invitations"] as const,
  users: (query: Partial<UserListQuery> = {}) => ["users", query] as const,
  academicYears: (query: object = {}) =>
    ["academics", "academic-years", query] as const,
  classes: (query: object = {}) => ["academics", "classes", query] as const,
  sections: (query: object = {}) => ["academics", "sections", query] as const,
  subjects: (query: object = {}) => ["academics", "subjects", query] as const,
  classSubjects: (classId: string) =>
    ["academics", "class-subjects", classId] as const,
  students: (query: object = {}) => ["students", "list", query] as const,
  student: (id: string) => ["students", "detail", id] as const,
  teachers: (query: object = {}) => ["teachers", "list", query] as const,
  teacher: (id: string) => ["teachers", "detail", id] as const,
  teacherAssignments: (id: string) => ["teachers", "assignments", id] as const,
  admissions: (query: object = {}) => ["admissions", "list", query] as const,
  admission: (id: string) => ["admissions", "detail", id] as const,
  attendanceSessions: (query: object = {}) =>
    ["attendance", "sessions", query] as const,
  attendanceSession: (id: string) => ["attendance", "session", id] as const,
  attendanceSummary: (query: object = {}) =>
    ["attendance", "summary", query] as const,
  feeTypes: (query: object = {}) => ["fees", "fee-types", query] as const,
  feeStructures: (query: object = {}) =>
    ["fees", "fee-structures", query] as const,
  invoices: (query: object = {}) => ["fees", "invoices", query] as const,
  invoice: (id: string) => ["fees", "invoice", id] as const,
  payments: (query: object = {}) => ["fees", "payments", query] as const,
  payment: (id: string) => ["fees", "payment", id] as const,
  gradingScales: () => ["grading-scales"] as const,
  exams: (query: object = {}) => ["exams", "list", query] as const,
  exam: (id: string) => ["exams", "detail", id] as const,
  marksGrid: (examId: string) => ["exams", "marks", examId] as const,
  results: (query: object = {}) => ["results", "list", query] as const,
  corrections: (examId: string) => ["corrections", examId] as const,
  noticeFeed: ["notices", "feed"] as const,
  notices: (query: object = {}) => ["notices", "list", query] as const,
  notice: (id: string) => ["notices", "detail", id] as const,
  dashboardSummary: ["dashboard", "summary"] as const,
  dashboardActivity: ["dashboard", "activity"] as const,
  auditLogs: (filters: object = {}) => ["audit-logs", filters] as const,
  report: (type: string, query: object = {}) =>
    ["reports", "preview", type, query] as const,
  reportExports: (query: object = {}) => ["reports", "exports", query] as const,
  platformSchools: (query: object = {}) =>
    ["platform", "schools", query] as const,
  platformUsers: (query: object = {}) => ["platform", "users", query] as const,
  platformAuditLogs: (filters: object = {}) =>
    ["platform", "audit-logs", filters] as const,
};
