"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { ExamStatus } from "@sms/contracts/exams";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import {
  useAcademicYears,
  useClasses,
  useSubjects,
} from "@/features/academics/api";
import { ListPagination } from "@/features/academics/ui";
import {
  createExam,
  useExams,
  useExamsInvalidation,
  useGradingScales,
} from "@/features/exams/api";
import { ApiError } from "@/lib/api/client";

const PAGE_SIZE = 25 as const;

function statusVariant(
  status: ExamStatus,
): "neutral" | "info" | "warning" | "success" {
  if (status === "published") return "success";
  if (status === "preview") return "warning";
  if (status === "marks_entry") return "info";
  return "neutral";
}

interface SubjectRowInput {
  subjectId: string;
  maxMarks: string;
  passMarks: string;
  examDate: string;
}

const EMPTY_SUBJECT: SubjectRowInput = {
  subjectId: "",
  maxMarks: "100",
  passMarks: "33",
  examDate: "",
};

function ExamsView() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const invalidate = useExamsInvalidation();

  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const search = searchParams.get("search") ?? "";
  const academicYearId = searchParams.get("academicYearId") ?? "";
  const classId = searchParams.get("classId") ?? "";
  const status = searchParams.get("status") ?? "";
  const [searchInput, setSearchInput] = React.useState(search);

  function updateParams(patch: Record<string, string | undefined>): void {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === "") params.delete(key);
      else params.set(key, value);
    }
    const next = params.toString();
    router.replace(next === "" ? "/app/exams" : `/app/exams?${next}`);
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

  const yearsQuery = useAcademicYears({ pageSize: 100 });
  const classesQuery = useClasses({ pageSize: 100 });
  const subjectsQuery = useSubjects({ pageSize: 100 });
  const scalesQuery = useGradingScales();

  const query = {
    page,
    pageSize: PAGE_SIZE,
    sortBy: "startsOn" as const,
    sortOrder: "desc" as const,
    ...(search === "" ? {} : { search }),
    ...(academicYearId === "" ? {} : { academicYearId }),
    ...(classId === "" ? {} : { classId }),
    ...(status === "" ? {} : { status: status as ExamStatus }),
  };
  const examsQuery = useExams(query);
  const data = examsQuery.data;
  const items = data?.items ?? [];
  const total = data?.totalItems ?? 0;
  const hasFilters =
    search !== "" || academicYearId !== "" || classId !== "" || status !== "";

  // Create exam dialog state
  const [createOpen, setCreateOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [formYear, setFormYear] = React.useState("");
  const [formClass, setFormClass] = React.useState("");
  const [formScale, setFormScale] = React.useState("");
  const [startsOn, setStartsOn] = React.useState("");
  const [endsOn, setEndsOn] = React.useState("");
  const [subjectRows, setSubjectRows] = React.useState<SubjectRowInput[]>([
    { ...EMPTY_SUBJECT },
  ]);
  const [busy, setBusy] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>(
    {},
  );

  const years = yearsQuery.data?.items ?? [];
  const classes = classesQuery.data?.items ?? [];
  const subjects = subjectsQuery.data?.items ?? [];
  const scales = scalesQuery.data?.items ?? [];

  function openCreate(): void {
    const currentYear = years.find((year) => year.isCurrent) ?? years[0];
    const defaultScale = scales.find((scale) => scale.isDefault) ?? scales[0];
    setFormYear(currentYear?.id ?? "");
    setFormScale(defaultScale?.id ?? "");
    setFormClass("");
    setName("");
    setStartsOn("");
    setEndsOn("");
    setSubjectRows([{ ...EMPTY_SUBJECT }]);
    setFormError(scales.length === 0 ? t("exams.create.needScale") : null);
    setFieldErrors({});
    setCreateOpen(true);
  }

  function updateSubjectRow(
    index: number,
    patch: Partial<SubjectRowInput>,
  ): void {
    setSubjectRows((rows) =>
      rows.map((row, position) =>
        position === index ? { ...row, ...patch } : row,
      ),
    );
  }

  async function submitCreate(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setFormError(null);
    setFieldErrors({});
    const filled = subjectRows.filter((row) => row.subjectId !== "");
    if (filled.length === 0) {
      setFormError(t("exams.create.needSubject"));
      return;
    }
    setBusy(true);
    try {
      await createExam({
        name: name.trim(),
        academicYearId: formYear,
        classId: formClass,
        gradingScaleId: formScale,
        startsOn,
        endsOn,
        subjects: filled.map((row) => ({
          subjectId: row.subjectId,
          maxMarks: row.maxMarks,
          passMarks: row.passMarks,
          ...(row.examDate === "" ? {} : { examDate: row.examDate }),
        })),
      });
      toast.success(t("exams.create.created"));
      setCreateOpen(false);
      invalidate();
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 422 && error.fieldErrors) {
          setFieldErrors(error.fieldErrors);
        } else {
          setFormError(error.message);
        }
      } else {
        setFormError(t("exams.common.failed"));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">{t("exams.title")}</h1>
          <p className="mt-1 text-text-muted">{t("exams.description")}</p>
        </div>
        <Button type="button" onClick={openCreate}>
          {t("exams.list.new")}
        </Button>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <TextField
          id="exam-search"
          label={t("exams.filters.search")}
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
        />
        <Select
          id="exam-year-filter"
          label={t("exams.filters.academicYear")}
          value={academicYearId === "" ? "all" : academicYearId}
          onValueChange={(value) =>
            updateParams({
              academicYearId: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("exams.filters.allYears") },
            ...years.map((year) => ({ value: year.id, label: year.name })),
          ]}
        />
        <Select
          id="exam-class-filter"
          label={t("exams.filters.class")}
          value={classId === "" ? "all" : classId}
          onValueChange={(value) =>
            updateParams({
              classId: value === "all" ? undefined : value,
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
          id="exam-status-filter"
          label={t("exams.filters.status")}
          value={status === "" ? "all" : status}
          onValueChange={(value) =>
            updateParams({
              status: value === "all" ? undefined : value,
              page: undefined,
            })
          }
          options={[
            { value: "all", label: t("exams.filters.allStatuses") },
            { value: "draft", label: t("exams.status.draft") },
            { value: "marks_entry", label: t("exams.status.marks_entry") },
            { value: "preview", label: t("exams.status.preview") },
            { value: "published", label: t("exams.status.published") },
          ]}
        />
        {hasFilters ? (
          <div className="flex items-end">
            <Button
              type="button"
              variant="ghost"
              onClick={() => router.replace("/app/exams")}
            >
              {t("exams.common.clearFilters")}
            </Button>
          </div>
        ) : null}
      </div>

      {examsQuery.isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton variant="row" />
          <Skeleton variant="row" />
        </div>
      ) : examsQuery.isError ? (
        <ErrorState
          title={t("exams.title")}
          description={t("exams.common.failed")}
          requestId={
            examsQuery.error instanceof ApiError
              ? examsQuery.error.requestId
              : undefined
          }
          retryLabel={t("common.retry")}
          onRetry={() => void examsQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            hasFilters ? t("exams.common.noResults") : t("exams.list.empty")
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("exams.title")}</caption>
            <thead className="bg-surface-2 text-left">
              <tr>
                <th scope="col" className="px-3 py-2">
                  {t("exams.list.name")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("exams.list.class")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("exams.list.year")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("exams.list.dates")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("exams.list.subjects")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("exams.filters.status")}
                </th>
                <th scope="col" className="px-3 py-2">
                  {t("exams.common.actions")}
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((exam) => (
                <tr key={exam.id} className="border-t border-border">
                  <td className="px-3 py-2">
                    <Link
                      href={`/app/exams/${exam.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {exam.name}
                    </Link>
                  </td>
                  <td className="px-3 py-2">{exam.className}</td>
                  <td className="px-3 py-2">{exam.academicYearName}</td>
                  <td className="px-3 py-2 tabular-nums">
                    {exam.startsOn} → {exam.endsOn}
                  </td>
                  <td className="px-3 py-2 tabular-nums">
                    {exam.subjects.length}
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge variant={statusVariant(exam.status)}>
                      {t(`exams.status.${exam.status}`)}
                    </StatusBadge>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-2">
                      <Link
                        href={`/app/exams/${exam.id}`}
                        className="text-sm text-primary hover:underline"
                      >
                        {t("exams.list.view")}
                      </Link>
                      <Link
                        href={`/app/exams/${exam.id}/marks`}
                        className="text-sm text-primary hover:underline"
                      >
                        {t("exams.detail.marksEntry")}
                      </Link>
                    </div>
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

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent
          title={t("exams.create.title")}
          description={t("exams.create.description")}
          closeLabel={t("common.close")}
        >
          <form
            className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto p-1"
            onSubmit={(event) => void submitCreate(event)}
          >
            {formError ? <Alert variant="danger">{formError}</Alert> : null}
            <TextField
              id="create-exam-name"
              label={t("exams.create.name")}
              value={name}
              maxLength={120}
              required
              onChange={(event) => setName(event.target.value)}
              error={fieldErrors.name}
            />
            <Select
              id="create-exam-year"
              label={t("exams.create.academicYear")}
              value={formYear}
              onValueChange={setFormYear}
              options={years.map((year) => ({
                value: year.id,
                label: year.name,
              }))}
              error={fieldErrors.academicYearId}
            />
            <Select
              id="create-exam-class"
              label={t("exams.create.class")}
              value={formClass}
              onValueChange={setFormClass}
              placeholder={t("exams.create.class")}
              options={classes.map((klass) => ({
                value: klass.id,
                label: klass.name,
              }))}
              error={fieldErrors.classId}
            />
            <Select
              id="create-exam-scale"
              label={t("exams.create.gradingScale")}
              value={formScale}
              onValueChange={setFormScale}
              options={scales.map((scale) => ({
                value: scale.id,
                label: scale.isDefault ? `${scale.name} ★` : scale.name,
              }))}
              error={fieldErrors.gradingScaleId}
            />
            <div className="flex gap-3">
              <TextField
                id="create-exam-starts"
                label={t("exams.create.startsOn")}
                type="date"
                value={startsOn}
                required
                onChange={(event) => setStartsOn(event.target.value)}
                error={fieldErrors.startsOn}
              />
              <TextField
                id="create-exam-ends"
                label={t("exams.create.endsOn")}
                type="date"
                value={endsOn}
                required
                onChange={(event) => setEndsOn(event.target.value)}
                error={fieldErrors.endsOn}
              />
            </div>

            <div className="flex flex-col gap-3">
              <span className="text-sm font-medium text-text">
                {t("exams.create.subjects")}
              </span>
              {subjectRows.map((row, index) => (
                <div
                  key={index}
                  className="grid grid-cols-2 gap-2 rounded-md border border-border p-2 md:grid-cols-4"
                >
                  <Select
                    id={`create-exam-subject-${index}`}
                    label={t("exams.create.subject")}
                    value={row.subjectId}
                    onValueChange={(value) =>
                      updateSubjectRow(index, { subjectId: value })
                    }
                    options={subjects.map((subject) => ({
                      value: subject.id,
                      label: subject.name,
                    }))}
                  />
                  <TextField
                    id={`create-exam-max-${index}`}
                    label={t("exams.create.maxMarks")}
                    inputMode="decimal"
                    value={row.maxMarks}
                    onChange={(event) =>
                      updateSubjectRow(index, { maxMarks: event.target.value })
                    }
                  />
                  <TextField
                    id={`create-exam-pass-${index}`}
                    label={t("exams.create.passMarks")}
                    inputMode="decimal"
                    value={row.passMarks}
                    onChange={(event) =>
                      updateSubjectRow(index, { passMarks: event.target.value })
                    }
                  />
                  <div className="flex items-end gap-2">
                    <TextField
                      id={`create-exam-date-${index}`}
                      label={t("exams.create.examDate")}
                      type="date"
                      value={row.examDate}
                      onChange={(event) =>
                        updateSubjectRow(index, {
                          examDate: event.target.value,
                        })
                      }
                    />
                    {subjectRows.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setSubjectRows((rows) =>
                            rows.filter((_, position) => position !== index),
                          )
                        }
                      >
                        {t("exams.create.remove")}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setSubjectRows((rows) => [...rows, { ...EMPTY_SUBJECT }])
                  }
                >
                  {t("exams.create.addSubject")}
                </Button>
              </div>
              {fieldErrors.subjects ? (
                <p className="text-sm text-danger">{fieldErrors.subjects}</p>
              ) : null}
            </div>

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCreateOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" loading={busy}>
                {t("exams.create.submit")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function ExamsPage() {
  return (
    <React.Suspense fallback={<Skeleton variant="card" />}>
      <ExamsView />
    </React.Suspense>
  );
}
