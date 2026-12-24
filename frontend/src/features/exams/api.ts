"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CorrectResultResponseSchema,
  ExamListSchema,
  ExamSchema,
  GradingScaleListSchema,
  GradingScaleSchema,
  MarksGridSchema,
  ResultCorrectionListSchema,
  ResultListSchema,
  SaveMarksResultSchema,
  type CorrectResultInput,
  type CorrectResultResponse,
  type CreateExamInput,
  type CreateGradingScaleInput,
  type Exam,
  type ExamList,
  type ExamListQuery,
  type GradingScale,
  type GradingScaleList,
  type MarksGrid,
  type ResultCorrectionList,
  type ResultList,
  type ResultListQuery,
  type SaveMarksInput,
  type SaveMarksResult,
  type UpdateExamInput,
  type UpdateExamStatusInput,
  type UpdateGradingScaleInput,
} from "@sms/contracts/exams";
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

// ---------------------------------------------------------------------------
// Grading scales
// ---------------------------------------------------------------------------

export function useGradingScales() {
  return useQuery<GradingScaleList>({
    queryKey: queryKeys.gradingScales(),
    queryFn: () =>
      apiRequest<GradingScaleList>("/grading-scales", {
        schema: GradingScaleListSchema,
      }),
    staleTime: 60_000,
  });
}

export function createGradingScale(
  input: CreateGradingScaleInput,
): Promise<GradingScale> {
  return apiRequest<GradingScale>("/grading-scales", {
    method: "POST",
    body: input,
    schema: GradingScaleSchema,
  });
}

export function updateGradingScale(
  id: string,
  input: UpdateGradingScaleInput,
): Promise<GradingScale> {
  return apiRequest<GradingScale>(`/grading-scales/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: input,
    schema: GradingScaleSchema,
  });
}

// ---------------------------------------------------------------------------
// Exams
// ---------------------------------------------------------------------------

export function useExams(query: Partial<ExamListQuery> = {}) {
  return useQuery<ExamList>({
    queryKey: queryKeys.exams(query),
    queryFn: () =>
      apiRequest<ExamList>(`/exams${queryString(query)}`, {
        schema: ExamListSchema,
      }),
    staleTime: 30_000,
  });
}

export function useExam(id: string | undefined) {
  return useQuery<Exam>({
    queryKey: queryKeys.exam(id ?? ""),
    queryFn: () =>
      apiRequest<Exam>(`/exams/${encodeURIComponent(id ?? "")}`, {
        schema: ExamSchema,
      }),
    enabled: id !== undefined && id !== "",
    staleTime: 30_000,
  });
}

export function createExam(input: CreateExamInput): Promise<Exam> {
  return apiRequest<Exam>("/exams", {
    method: "POST",
    body: input,
    schema: ExamSchema,
  });
}

export function updateExam(id: string, input: UpdateExamInput): Promise<Exam> {
  return apiRequest<Exam>(`/exams/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: input,
    schema: ExamSchema,
  });
}

export function updateExamStatus(
  id: string,
  input: UpdateExamStatusInput,
): Promise<Exam> {
  return apiRequest<Exam>(`/exams/${encodeURIComponent(id)}/status`, {
    method: "POST",
    body: input,
    schema: ExamSchema,
  });
}

// ---------------------------------------------------------------------------
// Marks entry
// ---------------------------------------------------------------------------

export function useMarksGrid(examId: string | undefined) {
  return useQuery<MarksGrid>({
    queryKey: queryKeys.marksGrid(examId ?? ""),
    queryFn: () =>
      apiRequest<MarksGrid>(
        `/exams/${encodeURIComponent(examId ?? "")}/marks`,
        {
          schema: MarksGridSchema,
        },
      ),
    enabled: examId !== undefined && examId !== "",
    staleTime: 0,
  });
}

export function saveMarks(
  examId: string,
  input: SaveMarksInput,
): Promise<SaveMarksResult> {
  return apiRequest<SaveMarksResult>(
    `/exams/${encodeURIComponent(examId)}/marks`,
    {
      method: "PUT",
      body: input,
      schema: SaveMarksResultSchema,
    },
  );
}

// ---------------------------------------------------------------------------
// Results and corrections
// ---------------------------------------------------------------------------

export function useResults(query: Partial<ResultListQuery> = {}) {
  return useQuery<ResultList>({
    queryKey: queryKeys.results(query),
    queryFn: () =>
      apiRequest<ResultList>(`/results${queryString(query)}`, {
        schema: ResultListSchema,
      }),
    staleTime: 30_000,
  });
}

export function correctResult(
  examId: string,
  studentId: string,
  input: CorrectResultInput,
): Promise<CorrectResultResponse> {
  return apiRequest<CorrectResultResponse>(
    `/exams/${encodeURIComponent(examId)}/results/${encodeURIComponent(studentId)}/corrections`,
    {
      method: "POST",
      body: input,
      schema: CorrectResultResponseSchema,
    },
  );
}

export function useCorrections(examId: string | undefined) {
  return useQuery<ResultCorrectionList>({
    queryKey: queryKeys.corrections(examId ?? ""),
    queryFn: () =>
      apiRequest<ResultCorrectionList>(
        `/exams/${encodeURIComponent(examId ?? "")}/corrections`,
        { schema: ResultCorrectionListSchema },
      ),
    enabled: examId !== undefined && examId !== "",
    staleTime: 30_000,
  });
}

/** Invalidates every exams/results/grading-scale query (after a mutation). */
export function useExamsInvalidation(): () => void {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: ["exams"] });
    void client.invalidateQueries({ queryKey: ["grading-scales"] });
    void client.invalidateQueries({ queryKey: ["results"] });
    void client.invalidateQueries({ queryKey: ["corrections"] });
  };
}
