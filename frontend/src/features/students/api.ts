"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DuplicateSuspectListSchema,
  EnrollmentListSchema,
  StudentListSchema,
  StudentSchema,
  type CreateStudentInput,
  type DuplicateSuspectList,
  type EnrollmentList,
  type Student,
  type StudentList,
  type StudentListQuery,
  type UpdateStudentInput,
} from "@sms/contracts/students";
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

export function listStudents(
  query: Partial<StudentListQuery> = {},
): Promise<StudentList> {
  return apiRequest<StudentList>(`/students${queryString(query)}`, {
    schema: StudentListSchema,
  });
}

export function useStudents(query: Partial<StudentListQuery> = {}) {
  return useQuery<StudentList>({
    queryKey: queryKeys.students(query),
    queryFn: () => listStudents(query),
    staleTime: 30_000,
  });
}

export function getStudent(id: string): Promise<Student> {
  return apiRequest<Student>(`/students/${encodeURIComponent(id)}`, {
    schema: StudentSchema,
  });
}

export function useStudent(id: string | undefined) {
  return useQuery<Student>({
    queryKey: queryKeys.student(id ?? ""),
    queryFn: () => getStudent(id ?? ""),
    enabled: id !== undefined && id !== "",
    staleTime: 30_000,
  });
}

export function useStudentEnrollments(id: string | undefined) {
  return useQuery<EnrollmentList>({
    queryKey: [...queryKeys.student(id ?? ""), "enrollments"],
    queryFn: () =>
      apiRequest<EnrollmentList>(
        `/students/${encodeURIComponent(id ?? "")}/enrollments`,
        { schema: EnrollmentListSchema },
      ),
    enabled: id !== undefined && id !== "",
    staleTime: 30_000,
  });
}

export function duplicateSuspects(params: {
  fullName: string;
  dateOfBirth?: string;
  guardianPhone?: string;
}): Promise<DuplicateSuspectList> {
  return apiRequest<DuplicateSuspectList>(
    `/students/duplicate-suspects${queryString(params)}`,
    { schema: DuplicateSuspectListSchema },
  );
}

export function createStudent(input: CreateStudentInput): Promise<Student> {
  return apiRequest<Student>("/students", {
    method: "POST",
    body: input,
    schema: StudentSchema,
  });
}

export function updateStudent(
  id: string,
  input: UpdateStudentInput,
): Promise<Student> {
  return apiRequest<Student>(`/students/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: input,
    schema: StudentSchema,
  });
}

export function setStudentActive(
  id: string,
  active: boolean,
): Promise<Student> {
  return apiRequest<Student>(
    `/students/${encodeURIComponent(id)}/${active ? "reactivate" : "deactivate"}`,
    { method: "POST", schema: StudentSchema },
  );
}

export function setStudentPhoto(id: string, fileId: string): Promise<Student> {
  return apiRequest<Student>(`/students/${encodeURIComponent(id)}/photo`, {
    method: "POST",
    body: { fileId },
    schema: StudentSchema,
  });
}

/** Invalidates every students list/detail after a mutation (domain key). */
export function useStudentsInvalidation(): () => Promise<void> {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["students"] });
}
