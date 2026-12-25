"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AttendanceReportSchema,
  FeeReportSchema,
  ReportExportListSchema,
  ReportExportSchema,
  ResultReportSchema,
  StudentReportSchema,
  type AttendanceReport,
  type AttendanceReportQuery,
  type CreateReportExportInput,
  type FeeReport,
  type FeeReportQuery,
  type ReportExport,
  type ReportExportList,
  type ReportExportListQuery,
  type ResultReport,
  type ResultReportQuery,
  type StudentReport,
  type StudentReportQuery,
} from "@sms/contracts/reports";
import {
  API_BASE_URL,
  apiRequest,
  apiRequestIdempotent,
} from "@/lib/api/client";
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

export function useStudentReport(
  query: Partial<StudentReportQuery> = {},
  enabled = true,
) {
  return useQuery<StudentReport>({
    queryKey: queryKeys.report("students", query),
    queryFn: () =>
      apiRequest<StudentReport>(`/reports/students${queryString(query)}`, {
        schema: StudentReportSchema,
      }),
    staleTime: 30_000,
    enabled,
  });
}

export function useAttendanceReport(
  query: Partial<AttendanceReportQuery> = {},
  enabled = true,
) {
  return useQuery<AttendanceReport>({
    queryKey: queryKeys.report("attendance", query),
    queryFn: () =>
      apiRequest<AttendanceReport>(`/reports/attendance${queryString(query)}`, {
        schema: AttendanceReportSchema,
      }),
    staleTime: 30_000,
    enabled,
  });
}

export function useFeeReport(
  query: Partial<FeeReportQuery> = {},
  enabled = true,
) {
  return useQuery<FeeReport>({
    queryKey: queryKeys.report("fees", query),
    queryFn: () =>
      apiRequest<FeeReport>(`/reports/fees${queryString(query)}`, {
        schema: FeeReportSchema,
      }),
    staleTime: 30_000,
    enabled,
  });
}

export function useResultReport(
  query: Partial<ResultReportQuery> = {},
  enabled = true,
) {
  return useQuery<ResultReport>({
    queryKey: queryKeys.report("results", query),
    queryFn: () =>
      apiRequest<ResultReport>(`/reports/results${queryString(query)}`, {
        schema: ResultReportSchema,
      }),
    staleTime: 30_000,
    enabled,
  });
}

export function useReportExports(
  query: Partial<ReportExportListQuery> = {},
  enabled = true,
) {
  return useQuery<ReportExportList>({
    queryKey: queryKeys.reportExports(query),
    queryFn: () =>
      apiRequest<ReportExportList>(`/reports/exports${queryString(query)}`, {
        schema: ReportExportListSchema,
      }),
    staleTime: 15_000,
    enabled,
  });
}

export function createReportExport(
  input: CreateReportExportInput,
): Promise<ReportExport> {
  return apiRequestIdempotent<ReportExport>("/reports/exports", {
    method: "POST",
    body: input,
    schema: ReportExportSchema,
  });
}

export function useCreateReportExport() {
  const client = useQueryClient();
  return useMutation<ReportExport, Error, CreateReportExportInput>({
    mutationFn: createReportExport,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["reports", "exports"] });
    },
  });
}

/**
 * Streams the authorised export download (no signed URL — ADR-013) and
 * saves it through a temporary object URL. The session cookie travels with
 * the request; no token is ever placed in a URL.
 */
export async function downloadReportExport(id: string): Promise<void> {
  const response = await fetch(
    `${API_BASE_URL}/reports/exports/${encodeURIComponent(id)}/download`,
    { credentials: "include", cache: "no-store" },
  );
  if (!response.ok) {
    throw new Error(`Download failed (${response.status})`);
  }
  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") ?? "";
  const match = /filename="([^"]+)"/.exec(disposition);
  const fileName = match?.[1] ?? "report.csv";
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
