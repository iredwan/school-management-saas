"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { AuthStatus } from "@sms/contracts/auth";
import { AuthStatusSchema } from "@sms/contracts/auth";
import type {
  PlatformAuditLogFeed,
  PlatformAuditLogQuery,
  PlatformSchoolActionInput,
  PlatformSchoolItem,
  PlatformSchoolList,
  PlatformSchoolQuery,
  PlatformUserList,
  PlatformUserQuery,
  SupportContext,
  SuspendPlatformSchoolInput,
} from "@sms/contracts/platform";
import {
  PlatformAuditLogFeedSchema,
  PlatformSchoolItemSchema,
  PlatformSchoolListSchema,
  PlatformUserListSchema,
  SupportContextSchema,
} from "@sms/contracts/platform";
import { apiRequest } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";

function queryString(query: object): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value));
    }
  }
  const encoded = params.toString();
  return encoded === "" ? "" : `?${encoded}`;
}

export function usePlatformSchools(query: Partial<PlatformSchoolQuery> = {}) {
  return useQuery<PlatformSchoolList>({
    queryKey: queryKeys.platformSchools(query),
    queryFn: () =>
      apiRequest<PlatformSchoolList>(`/platform/schools${queryString(query)}`, {
        schema: PlatformSchoolListSchema,
      }),
    staleTime: 30_000,
  });
}

export function approvePlatformSchool(
  schoolId: string,
  input: PlatformSchoolActionInput,
): Promise<PlatformSchoolItem> {
  return apiRequest<PlatformSchoolItem>(
    `/platform/schools/${encodeURIComponent(schoolId)}/approve`,
    { method: "POST", body: input, schema: PlatformSchoolItemSchema },
  );
}

export function suspendPlatformSchool(
  schoolId: string,
  input: SuspendPlatformSchoolInput,
): Promise<PlatformSchoolItem> {
  return apiRequest<PlatformSchoolItem>(
    `/platform/schools/${encodeURIComponent(schoolId)}/suspend`,
    { method: "POST", body: input, schema: PlatformSchoolItemSchema },
  );
}

export function archivePlatformSchool(
  schoolId: string,
  input: PlatformSchoolActionInput,
): Promise<PlatformSchoolItem> {
  return apiRequest<PlatformSchoolItem>(
    `/platform/schools/${encodeURIComponent(schoolId)}/archive`,
    { method: "POST", body: input, schema: PlatformSchoolItemSchema },
  );
}

/** Enters read-only support mode for one school (AppFlow §5.12). */
export function startSupportMode(schoolId: string): Promise<SupportContext> {
  return apiRequest<SupportContext>(
    `/platform/schools/${encodeURIComponent(schoolId)}/support`,
    { method: "POST", body: {}, schema: SupportContextSchema },
  );
}

export function stopSupportMode(): Promise<AuthStatus> {
  return apiRequest<AuthStatus>("/platform/support", {
    method: "DELETE",
    schema: AuthStatusSchema,
  });
}

export function usePlatformUsers(query: Partial<PlatformUserQuery> = {}) {
  return useQuery<PlatformUserList>({
    queryKey: queryKeys.platformUsers(query),
    queryFn: () =>
      apiRequest<PlatformUserList>(`/platform/users${queryString(query)}`, {
        schema: PlatformUserListSchema,
      }),
    staleTime: 30_000,
  });
}

export type PlatformAuditFilters = Pick<
  PlatformAuditLogQuery,
  "schoolId" | "actorUserId" | "action" | "targetType" | "from" | "to"
>;

export function fetchPlatformAuditLogs(
  filters: PlatformAuditFilters,
  cursor?: string,
): Promise<PlatformAuditLogFeed> {
  return apiRequest<PlatformAuditLogFeed>(
    `/platform/audit-logs${queryString({ limit: 20, ...filters, cursor })}`,
    { schema: PlatformAuditLogFeedSchema },
  );
}

export function usePlatformAuditLogs(filters: PlatformAuditFilters) {
  return useInfiniteQuery<PlatformAuditLogFeed, Error>({
    queryKey: queryKeys.platformAuditLogs(filters),
    queryFn: ({ pageParam }) =>
      fetchPlatformAuditLogs(
        filters,
        typeof pageParam === "string" ? pageParam : undefined,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}
