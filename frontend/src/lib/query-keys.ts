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
};
