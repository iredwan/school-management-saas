"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AttendanceSessionDetailSchema,
  AttendanceSessionListSchema,
  AttendanceSummarySchema,
  type AttendanceSessionDetail,
  type AttendanceSessionList,
  type AttendanceSessionListQuery,
  type AttendanceSummary,
  type AttendanceSummaryQuery,
  type BulkUpsertRecordsInput,
  type OpenAttendanceSessionInput,
} from "@sms/contracts/attendance";
import { apiRequest } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";

function toQueryString(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, value);
  }
  const encoded = search.toString();
  return encoded === "" ? "" : `?${encoded}`;
}

function queryString(query: object): string {
  const params: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) params[key] = String(value);
  }
  return toQueryString(params);
}

export function listAttendanceSessions(
  query: Partial<AttendanceSessionListQuery> = {},
): Promise<AttendanceSessionList> {
  return apiRequest<AttendanceSessionList>(
    `/attendance/sessions${queryString(query)}`,
    { schema: AttendanceSessionListSchema },
  );
}

export function useAttendanceSessions(
  query: Partial<AttendanceSessionListQuery> = {},
) {
  return useQuery<AttendanceSessionList>({
    queryKey: queryKeys.attendanceSessions(query),
    queryFn: () => listAttendanceSessions(query),
    staleTime: 30_000,
  });
}

export function useAttendanceSession(id: string | undefined) {
  return useQuery<AttendanceSessionDetail>({
    queryKey: queryKeys.attendanceSession(id ?? ""),
    queryFn: () =>
      apiRequest<AttendanceSessionDetail>(
        `/attendance/sessions/${encodeURIComponent(id ?? "")}`,
        { schema: AttendanceSessionDetailSchema },
      ),
    enabled: id !== undefined && id !== "",
    staleTime: 30_000,
  });
}

export function openAttendanceSession(
  input: OpenAttendanceSessionInput,
): Promise<AttendanceSessionDetail> {
  return apiRequest<AttendanceSessionDetail>("/attendance/sessions", {
    method: "POST",
    body: input,
    schema: AttendanceSessionDetailSchema,
  });
}

export function putAttendanceRecords(
  id: string,
  input: BulkUpsertRecordsInput,
): Promise<AttendanceSessionDetail> {
  return apiRequest<AttendanceSessionDetail>(
    `/attendance/sessions/${encodeURIComponent(id)}/records`,
    {
      method: "PUT",
      body: input,
      schema: AttendanceSessionDetailSchema,
    },
  );
}

export function finalizeAttendanceSession(
  id: string,
): Promise<AttendanceSessionDetail> {
  return apiRequest<AttendanceSessionDetail>(
    `/attendance/sessions/${encodeURIComponent(id)}/finalize`,
    { method: "POST", schema: AttendanceSessionDetailSchema },
  );
}

export function reopenAttendanceSession(
  id: string,
  reason: string,
): Promise<AttendanceSessionDetail> {
  return apiRequest<AttendanceSessionDetail>(
    `/attendance/sessions/${encodeURIComponent(id)}/reopen`,
    {
      method: "POST",
      body: { reason },
      schema: AttendanceSessionDetailSchema,
    },
  );
}

export function useAttendanceSummary(
  query: AttendanceSummaryQuery,
  enabled = true,
) {
  return useQuery<AttendanceSummary>({
    queryKey: queryKeys.attendanceSummary(query),
    queryFn: () =>
      apiRequest<AttendanceSummary>(
        `/attendance/summary${queryString(query)}`,
        { schema: AttendanceSummarySchema },
      ),
    enabled,
    staleTime: 30_000,
  });
}

export function useAttendanceInvalidation(): () => Promise<void> {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["attendance"] });
}
