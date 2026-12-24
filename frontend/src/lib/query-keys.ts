import type { UserListQuery } from "@sms/contracts/users";

/** Centralised TanStack Query keys (TRD §4). */
export const queryKeys = {
  me: ["me"] as const,
  sessions: ["sessions"] as const,
  school: ["school"] as const,
  settings: ["settings"] as const,
  invitations: ["invitations"] as const,
  users: (query: Partial<UserListQuery> = {}) => ["users", query] as const,
};
