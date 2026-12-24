"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AcademicYearListSchema,
  AcademicYearSchema,
  ClassListSchema,
  ClassSchema,
  ClassSubjectListSchema,
  SectionListSchema,
  SectionSchema,
  SubjectListSchema,
  SubjectSchema,
  type AcademicYear,
  type AcademicYearList,
  type AcademicYearListQuery,
  type AssignClassSubjectInput,
  type Class,
  type ClassList,
  type ClassListQuery,
  type ClassSubjectList,
  type CreateAcademicYearInput,
  type CreateClassInput,
  type CreateSectionInput,
  type CreateSubjectInput,
  type Section,
  type SectionList,
  type SectionListQuery,
  type Subject,
  type SubjectList,
  type SubjectListQuery,
  type UpdateAcademicYearInput,
  type UpdateClassInput,
  type UpdateSectionInput,
  type UpdateSubjectInput,
} from "@sms/contracts/academics";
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

// ---------------------------------------------------------------------------
// Academic years
// ---------------------------------------------------------------------------

export function listAcademicYears(
  query: Partial<AcademicYearListQuery> = {},
): Promise<AcademicYearList> {
  return apiRequest<AcademicYearList>(`/academic-years${queryString(query)}`, {
    schema: AcademicYearListSchema,
  });
}

export function useAcademicYears(query: Partial<AcademicYearListQuery> = {}) {
  return useQuery<AcademicYearList>({
    queryKey: queryKeys.academicYears(query),
    queryFn: () => listAcademicYears(query),
    staleTime: 30_000,
  });
}

export function createAcademicYear(
  input: CreateAcademicYearInput,
): Promise<AcademicYear> {
  return apiRequest<AcademicYear>("/academic-years", {
    method: "POST",
    body: input,
    schema: AcademicYearSchema,
  });
}

export function updateAcademicYear(
  id: string,
  input: UpdateAcademicYearInput,
): Promise<AcademicYear> {
  return apiRequest<AcademicYear>(`/academic-years/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: input,
    schema: AcademicYearSchema,
  });
}

export function setCurrentAcademicYear(id: string): Promise<AcademicYear> {
  return apiRequest<AcademicYear>(
    `/academic-years/${encodeURIComponent(id)}/set-current`,
    { method: "POST", schema: AcademicYearSchema },
  );
}

export function deleteAcademicYear(id: string): Promise<AcademicYear> {
  return apiRequest<AcademicYear>(`/academic-years/${encodeURIComponent(id)}`, {
    method: "DELETE",
    schema: AcademicYearSchema,
  });
}

// ---------------------------------------------------------------------------
// Classes + class ↔ subject links
// ---------------------------------------------------------------------------

export function listClasses(
  query: Partial<ClassListQuery> = {},
): Promise<ClassList> {
  return apiRequest<ClassList>(`/classes${queryString(query)}`, {
    schema: ClassListSchema,
  });
}

export function useClasses(query: Partial<ClassListQuery> = {}) {
  return useQuery<ClassList>({
    queryKey: queryKeys.classes(query),
    queryFn: () => listClasses(query),
    staleTime: 30_000,
  });
}

export function createClass(input: CreateClassInput): Promise<Class> {
  return apiRequest<Class>("/classes", {
    method: "POST",
    body: input,
    schema: ClassSchema,
  });
}

export function updateClass(
  id: string,
  input: UpdateClassInput,
): Promise<Class> {
  return apiRequest<Class>(`/classes/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: input,
    schema: ClassSchema,
  });
}

export function deleteClass(id: string): Promise<Class> {
  return apiRequest<Class>(`/classes/${encodeURIComponent(id)}`, {
    method: "DELETE",
    schema: ClassSchema,
  });
}

export function listClassSubjects(classId: string): Promise<ClassSubjectList> {
  return apiRequest<ClassSubjectList>(
    `/classes/${encodeURIComponent(classId)}/subjects`,
    { schema: ClassSubjectListSchema },
  );
}

export function useClassSubjects(classId: string | undefined) {
  return useQuery<ClassSubjectList>({
    queryKey: queryKeys.classSubjects(classId ?? ""),
    queryFn: () => listClassSubjects(classId ?? ""),
    enabled: classId !== undefined && classId !== "",
    staleTime: 30_000,
  });
}

export function assignClassSubject(
  classId: string,
  input: AssignClassSubjectInput,
): Promise<ClassSubjectList> {
  return apiRequest<ClassSubjectList>(
    `/classes/${encodeURIComponent(classId)}/subjects`,
    { method: "POST", body: input, schema: ClassSubjectListSchema },
  );
}

export function unassignClassSubject(
  classId: string,
  subjectId: string,
): Promise<ClassSubjectList> {
  return apiRequest<ClassSubjectList>(
    `/classes/${encodeURIComponent(classId)}/subjects/${encodeURIComponent(subjectId)}`,
    { method: "DELETE", schema: ClassSubjectListSchema },
  );
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

export function listSections(
  query: Partial<SectionListQuery> = {},
): Promise<SectionList> {
  return apiRequest<SectionList>(`/sections${queryString(query)}`, {
    schema: SectionListSchema,
  });
}

export function useSections(query: Partial<SectionListQuery> = {}) {
  return useQuery<SectionList>({
    queryKey: queryKeys.sections(query),
    queryFn: () => listSections(query),
    staleTime: 30_000,
  });
}

export function createSection(input: CreateSectionInput): Promise<Section> {
  return apiRequest<Section>("/sections", {
    method: "POST",
    body: input,
    schema: SectionSchema,
  });
}

export function updateSection(
  id: string,
  input: UpdateSectionInput,
): Promise<Section> {
  return apiRequest<Section>(`/sections/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: input,
    schema: SectionSchema,
  });
}

export function deleteSection(id: string): Promise<Section> {
  return apiRequest<Section>(`/sections/${encodeURIComponent(id)}`, {
    method: "DELETE",
    schema: SectionSchema,
  });
}

// ---------------------------------------------------------------------------
// Subjects
// ---------------------------------------------------------------------------

export function listSubjects(
  query: Partial<SubjectListQuery> = {},
): Promise<SubjectList> {
  return apiRequest<SubjectList>(`/subjects${queryString(query)}`, {
    schema: SubjectListSchema,
  });
}

export function useSubjects(query: Partial<SubjectListQuery> = {}) {
  return useQuery<SubjectList>({
    queryKey: queryKeys.subjects(query),
    queryFn: () => listSubjects(query),
    staleTime: 30_000,
  });
}

export function createSubject(input: CreateSubjectInput): Promise<Subject> {
  return apiRequest<Subject>("/subjects", {
    method: "POST",
    body: input,
    schema: SubjectSchema,
  });
}

export function updateSubject(
  id: string,
  input: UpdateSubjectInput,
): Promise<Subject> {
  return apiRequest<Subject>(`/subjects/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: input,
    schema: SubjectSchema,
  });
}

export function deleteSubject(id: string): Promise<Subject> {
  return apiRequest<Subject>(`/subjects/${encodeURIComponent(id)}`, {
    method: "DELETE",
    schema: SubjectSchema,
  });
}

// ---------------------------------------------------------------------------
// Cache invalidation
// ---------------------------------------------------------------------------

/** Invalidates every academics list after a mutation (domain-level key). */
export function useAcademicsInvalidation(): () => Promise<void> {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["academics"] });
}
