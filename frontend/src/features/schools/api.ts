"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  SchoolProfileSchema,
  SchoolSettingsSchema,
  type SchoolProfile,
  type SchoolSettings,
  type UpdateSchoolInput,
  type UpdateSchoolSettingsInput,
} from "@sms/contracts/schools";
import { apiRequest } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";

export function fetchSchool(): Promise<SchoolProfile> {
  return apiRequest<SchoolProfile>("/schools/current", {
    schema: SchoolProfileSchema,
  });
}

export function useSchool() {
  return useQuery<SchoolProfile>({
    queryKey: queryKeys.school,
    queryFn: fetchSchool,
    staleTime: 30_000,
  });
}

export function useUpdateSchool() {
  const queryClient = useQueryClient();
  return useMutation<SchoolProfile, Error, UpdateSchoolInput>({
    mutationFn: (input) =>
      apiRequest<SchoolProfile>("/schools/current", {
        method: "PATCH",
        body: input,
        schema: SchoolProfileSchema,
      }),
    onSuccess: (school) => {
      queryClient.setQueryData(queryKeys.school, school);
      // The shell shows the school name from `GET /auth/me` (memberships),
      // so a rename must refresh that cache too.
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
  });
}

export function fetchSettings(): Promise<SchoolSettings> {
  return apiRequest<SchoolSettings>("/schools/current/settings", {
    schema: SchoolSettingsSchema,
  });
}

export function useSettings() {
  return useQuery<SchoolSettings>({
    queryKey: queryKeys.settings,
    queryFn: fetchSettings,
    staleTime: 30_000,
  });
}

export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation<SchoolSettings, Error, UpdateSchoolSettingsInput>({
    mutationFn: (input) =>
      apiRequest<SchoolSettings>("/schools/current/settings", {
        method: "PATCH",
        body: input,
        schema: SchoolSettingsSchema,
      }),
    onSuccess: (settings) => {
      queryClient.setQueryData(queryKeys.settings, settings);
    },
  });
}
