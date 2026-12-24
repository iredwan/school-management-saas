"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  TeacherAssignmentListSchema,
  TeacherListSchema,
  TeacherSchema,
  type CreateTeacherAssignmentInput,
  type CreateTeacherInput,
  type Teacher,
  type TeacherAssignmentList,
  type TeacherList,
  type TeacherListQuery,
  type UpdateTeacherInput,
} from "@sms/contracts/teachers";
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

export function listTeachers(
  query: Partial<TeacherListQuery> = {},
): Promise<TeacherList> {
  return apiRequest<TeacherList>(`/teachers${queryString(query)}`, {
    schema: TeacherListSchema,
  });
}

export function useTeachers(query: Partial<TeacherListQuery> = {}) {
  return useQuery<TeacherList>({
    queryKey: queryKeys.teachers(query),
    queryFn: () => listTeachers(query),
    staleTime: 30_000,
  });
}

export function useTeacher(id: string | undefined) {
  return useQuery<Teacher>({
    queryKey: queryKeys.teacher(id ?? ""),
    queryFn: () =>
      apiRequest<Teacher>(`/teachers/${encodeURIComponent(id ?? "")}`, {
        schema: TeacherSchema,
      }),
    enabled: id !== undefined && id !== "",
    staleTime: 30_000,
  });
}

export function useTeacherAssignments(id: string | undefined) {
  return useQuery<TeacherAssignmentList>({
    queryKey: queryKeys.teacherAssignments(id ?? ""),
    queryFn: () =>
      apiRequest<TeacherAssignmentList>(
        `/teachers/${encodeURIComponent(id ?? "")}/assignments`,
        { schema: TeacherAssignmentListSchema },
      ),
    enabled: id !== undefined && id !== "",
    staleTime: 30_000,
  });
}

export function createTeacher(input: CreateTeacherInput): Promise<Teacher> {
  return apiRequest<Teacher>("/teachers", {
    method: "POST",
    body: input,
    schema: TeacherSchema,
  });
}

export function updateTeacher(
  id: string,
  input: UpdateTeacherInput,
): Promise<Teacher> {
  return apiRequest<Teacher>(`/teachers/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: input,
    schema: TeacherSchema,
  });
}

export function setTeacherActive(
  id: string,
  active: boolean,
): Promise<Teacher> {
  return apiRequest<Teacher>(
    `/teachers/${encodeURIComponent(id)}/${active ? "reactivate" : "deactivate"}`,
    { method: "POST", schema: TeacherSchema },
  );
}

export function addTeacherAssignment(
  id: string,
  input: CreateTeacherAssignmentInput,
): Promise<TeacherAssignmentList> {
  return apiRequest<TeacherAssignmentList>(
    `/teachers/${encodeURIComponent(id)}/assignments`,
    { method: "POST", body: input, schema: TeacherAssignmentListSchema },
  );
}

export function removeTeacherAssignment(
  id: string,
  assignmentId: string,
): Promise<TeacherAssignmentList> {
  return apiRequest<TeacherAssignmentList>(
    `/teachers/${encodeURIComponent(id)}/assignments/${encodeURIComponent(assignmentId)}`,
    { method: "DELETE", schema: TeacherAssignmentListSchema },
  );
}

export function useTeachersInvalidation(): () => Promise<void> {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["teachers"] });
}
