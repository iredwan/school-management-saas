"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  DashboardActivitySchema,
  DashboardSummarySchema,
  type DashboardActivity,
  type DashboardSummary,
} from "@sms/contracts/dashboard";
import {
  AuditLogFeedSchema,
  type AuditLogFeed,
  type AuditLogQuery,
} from "@sms/contracts/audit";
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

export function useDashboardSummary() {
  return useQuery<DashboardSummary>({
    queryKey: queryKeys.dashboardSummary,
    queryFn: () =>
      apiRequest<DashboardSummary>("/dashboard/summary", {
        schema: DashboardSummarySchema,
      }),
    staleTime: 30_000,
  });
}

export function fetchDashboardActivity(
  cursor?: string,
): Promise<DashboardActivity> {
  return apiRequest<DashboardActivity>(
    `/dashboard/activity${queryString({ limit: 20, cursor })}`,
    { schema: DashboardActivitySchema },
  );
}

export function useDashboardActivity() {
  return useInfiniteQuery<DashboardActivity, Error>({
    queryKey: queryKeys.dashboardActivity,
    queryFn: ({ pageParam }) =>
      fetchDashboardActivity(
        typeof pageParam === "string" ? pageParam : undefined,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

export type AuditFilters = Pick<
  AuditLogQuery,
  "actorUserId" | "action" | "targetType" | "from" | "to"
>;

export function fetchAuditLogs(
  filters: AuditFilters,
  cursor?: string,
): Promise<AuditLogFeed> {
  return apiRequest<AuditLogFeed>(
    `/audit-logs${queryString({ limit: 20, ...filters, cursor })}`,
    { schema: AuditLogFeedSchema },
  );
}

export function useAuditLogs(filters: AuditFilters) {
  return useInfiniteQuery<AuditLogFeed, Error>({
    queryKey: queryKeys.auditLogs(filters),
    queryFn: ({ pageParam }) =>
      fetchAuditLogs(
        filters,
        typeof pageParam === "string" ? pageParam : undefined,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}
