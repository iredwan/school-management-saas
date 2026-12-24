"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import { useClasses, useSections } from "@/features/academics/api";
import { ListPagination } from "@/features/academics/ui";
import { useExams, useResults } from "@/features/exams/api";
import { ApiError } from "@/lib/api/client";

const PAGE_SIZE = 25 as const;

function ResultsView() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();

  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const search = searchParams.get("search") ?? "";
  const examId = searchParams.get("examId") ?? "";
  const classId = searchParams.get("classId") ?? "";
  const sectionId = searchParams.get("sectionId") ?? "";
  const published = searchParams.get("published") ?? "";
  const [searchInput, setSearchInput] = React.useState(search);

  function updateParams(patch: Record<string, string | undefined>): void {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === "") params.delete(key);
      else params.set(key, value);
    }
    const next = params.toString();
    router.replace(next === "" ? "/app/results" : `/app/results?${next}`);
  }

  React.useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput !== search) {
        updateParams({ search: searchInput || undefined, page: undefined });
      }
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const examsQuery = useExams({ pageSize: 100 });
  const classesQuery = useClasses({ pageSize: 100 });
  const sectionsQuery = useSections({ pageSize: 100 });

  const query = {
    page,
    pageSize: PAGE_SIZE,
    ...(search === "" ? {} : { search }),
    ...(examId === "" ? {} : { examId }),
    ...(classId === "" ? {} : { classId }),
    ...(sectionId === "" ? {} : { sectionId }),
    ...(published === "" ? {} : { published: published === "true" }),
  };
  const resultsQuery = useResults(query);
  const data = resultsQuery.data;
  const items = data?.items ?? [];
  const total = data?.totalItems ?? 0;
  const hasFilters =
    search !== "" ||
    examId !== "" ||
    classId !== "" ||
    sectionId !== "" ||
    published !== "";

  const exams = examsQuery.data?.items ?? [];
  const classes = classesQuery.data?.items ?? [];
  const sections = (sectionsQuery.data?.items ?? []).filter(
    (section) => classId === "" || section.classId === classId,
  );

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-text">
          {t("exams.results.title")}
        </h1>
        <p className="mt-1 text-text-muted">{t("exams.results.description")}</p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <TextField
          id="results-search"
          label={t("exams.results.search")}
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
        />
        <Select
          id="results-exam"
          label={t("exams.results.exam")}
          value={examId === "" ? "all" : examId}
          onValueChange={(value) =>
            updateParams({
              examId: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("exams.results.allExams") },
            ...exams.map((exam) => ({
              value: exam.id,
              label: `${exam.name} · ${exam.className}`,
            })),
          ]}
        />
        <Select
          id="results-class"
          label={t("exams.filters.class")}
          value={classId === "" ? "all" : classId}
          onValueChange={(value) =>
            updateParams({
              classId: value === "all" ? undefined : value,
              sectionId: undefined,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("exams.filters.allClasses") },
            ...classes.map((klass) => ({
              value: klass.id,
              label: klass.name,
            })),
          ]}
        />
        <Select
          id="results-section"
          label={t("exams.results.section")}
          value={sectionId === "" ? "all" : sectionId}
          onValueChange={(value) =>
            updateParams({
              sectionId: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("exams.results.allSections") },
            ...sections.map((section) => ({
              value: section.id,
              label: section.name,
            })),
          ]}
        />
        <Select
          id="results-published"
          label={t("exams.results.publishedFilter")}
          value={published === "" ? "any" : published}
          onValueChange={(value) =>
            updateParams({
              published: value === "any" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "any", label: t("exams.results.anyPublication") },
            { value: "true", label: t("exams.results.onlyPublished") },
            { value: "false", label: t("exams.results.onlyPreview") },
          ]}
        />
        {hasFilters ? (
          <div className="flex items-end">
            <button
              type="button"
              className="h-10 rounded-md px-3 text-sm text-primary hover:underline"
              onClick={() => router.replace("/app/results")}
            >
              {t("exams.common.clearFilters")}
            </button>
          </div>
        ) : null}
      </div>

      {resultsQuery.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton variant="row" />
          <Skeleton variant="row" />
        </div>
      ) : resultsQuery.isError ? (
        <ErrorState
          title={t("exams.results.title")}
          description={t("exams.results.failed")}
          requestId={
            resultsQuery.error instanceof ApiError
              ? resultsQuery.error.requestId
              : undefined
          }
          retryLabel={t("common.retry")}
          onRetry={() => void resultsQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            hasFilters ? t("exams.common.noResults") : t("exams.results.empty")
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("exams.results.title")}</caption>
            <thead className="bg-surface-2 text-left">
              <tr>
                <th scope="col" className="px-3 py-2">
                  {t("exams.results.student")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("exams.results.exam")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("exams.results.class")}
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  {t("exams.results.total")}
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  {t("exams.results.percentage")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("exams.results.grade")}
                </th>
                <th scope="col" className="px-3 py-2 text-right">
                  {t("exams.results.rank")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("exams.results.pass")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("exams.results.publishedFilter")}
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-t border-border">
                  <td className="px-3 py-2">
                    {item.studentName}
                    <span className="block text-xs text-text-muted">
                      {item.studentCode}
                    </span>
                  </td>
                  <td className="px-3 py-2">{item.examName}</td>
                  <td className="px-3 py-2">
                    {item.className}
                    {item.sectionName === null ? "" : ` · ${item.sectionName}`}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {item.totalMarks}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {item.percentage}%
                  </td>
                  <td className="px-3 py-2">
                    {item.gradeLabel === "" ? "—" : item.gradeLabel}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {item.rank ?? "—"}
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge variant={item.isPass ? "success" : "danger"}>
                      {item.isPass
                        ? t("exams.results.pass")
                        : t("exams.results.fail")}
                    </StatusBadge>
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge
                      variant={
                        item.publishedAt === null ? "warning" : "success"
                      }
                    >
                      {item.publishedAt === null
                        ? t("exams.results.draft")
                        : t("exams.results.published")}
                    </StatusBadge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ListPagination
        total={total}
        page={page}
        pageSize={PAGE_SIZE}
        hasFilters={hasFilters}
        onPrevious={() => updateParams({ page: String(page - 1) })}
        onNext={() => updateParams({ page: String(page + 1) })}
        labels={{
          showing: t("exams.common.showing"),
          previous: t("exams.common.previous"),
          next: t("exams.common.next"),
        }}
      />
    </div>
  );
}

export default function ResultsPage() {
  return (
    <React.Suspense fallback={<Skeleton variant="card" />}>
      <ResultsView />
    </React.Suspense>
  );
}
