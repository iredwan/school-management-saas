"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AdmissionListSchema,
  ApplicationSchema,
  type AdmissionApplication,
  type AdmissionList,
  type AdmissionListQuery,
  type AdmissionTransitionInput,
  type CreateAdmissionInput,
  type UpdateAdmissionInput,
} from "@sms/contracts/admissions";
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

export function useAdmissions(query: Partial<AdmissionListQuery> = {}) {
  return useQuery<AdmissionList>({
    queryKey: queryKeys.admissions(query),
    queryFn: () =>
      apiRequest<AdmissionList>(`/admissions${queryString(query)}`, {
        schema: AdmissionListSchema,
      }),
    staleTime: 30_000,
  });
}

export function useAdmission(id: string | undefined) {
  return useQuery<AdmissionApplication>({
    queryKey: queryKeys.admission(id ?? ""),
    queryFn: () =>
      apiRequest<AdmissionApplication>(
        `/admissions/${encodeURIComponent(id ?? "")}`,
        { schema: ApplicationSchema },
      ),
    enabled: id !== undefined && id !== "",
    staleTime: 30_000,
  });
}

export function createAdmission(
  input: CreateAdmissionInput,
): Promise<AdmissionApplication> {
  return apiRequest<AdmissionApplication>("/admissions", {
    method: "POST",
    body: input,
    schema: ApplicationSchema,
  });
}

export function updateAdmission(
  id: string,
  input: UpdateAdmissionInput,
): Promise<AdmissionApplication> {
  return apiRequest<AdmissionApplication>(
    `/admissions/${encodeURIComponent(id)}`,
    { method: "PATCH", body: input, schema: ApplicationSchema },
  );
}

export function transitionAdmission(
  id: string,
  input: AdmissionTransitionInput,
): Promise<AdmissionApplication> {
  return apiRequest<AdmissionApplication>(
    `/admissions/${encodeURIComponent(id)}/transition`,
    { method: "POST", body: input, schema: ApplicationSchema },
  );
}

export function useAdmissionsInvalidation(): () => Promise<void> {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["admissions"] });
}
