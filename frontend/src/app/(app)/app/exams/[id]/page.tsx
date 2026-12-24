"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type {
  Exam,
  ExamStatus,
  MarkStatus,
  ResultRow,
} from "@sms/contracts/exams";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import {
  correctResult,
  updateExamStatus,
  useCorrections,
  useExam,
  useExamsInvalidation,
  useMarksGrid,
  useResults,
} from "@/features/exams/api";
import { ApiError } from "@/lib/api/client";

function statusVariant(
  status: ExamStatus,
): "neutral" | "info" | "warning" | "success" {
  if (status === "published") return "success";
  if (status === "preview") return "warning";
  if (status === "marks_entry") return "info";
  return "neutral";
}

function ExamDetailView() {
  const t = useTranslations();
  const params = useParams<{ id: string }>();
  const examId = params.id;
  const invalidate = useExamsInvalidation();

  const examQuery = useExam(examId);
  const resultsQuery = useResults(
    examQuery.data?.status === "preview" ||
      examQuery.data?.status === "published"
      ? { examId, pageSize: 100, sortBy: "percentage", sortOrder: "desc" }
      : {},
  );
  const correctionsQuery = useCorrections(
    examQuery.data?.status === "published" ? examId : undefined,
  );
  const gridQuery = useMarksGrid(
    examQuery.data?.status === "published" ? examId : undefined,
  );

  const [busy, setBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [publishOpen, setPublishOpen] = React.useState(false);
  const [publishBusy, setPublishBusy] = React.useState(false);

  // Correction dialog state
  const [correctionTarget, setCorrectionTarget] =
    React.useState<ResultRow | null>(null);
  const [correctionSubject, setCorrectionSubject] = React.useState("");
  const [correctionStatus, setCorrectionStatus] =
    React.useState<MarkStatus>("present");
  const [correctionMarks, setCorrectionMarks] = React.useState("");
  const [correctionReason, setCorrectionReason] = React.useState("");
  const [correctionBusy, setCorrectionBusy] = React.useState(false);
  const [correctionError, setCorrectionError] = React.useState<string | null>(
    null,
  );
  const [correctionFieldErrors, setCorrectionFieldErrors] = React.useState<
    Record<string, string>
  >({});

  if (examQuery.isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton variant="text" />
        <Skeleton variant="card" />
      </div>
    );
  }
  if (examQuery.isError || examQuery.data === undefined) {
    return (
      <ErrorState
        title={t("exams.detail.title")}
        description={t("exams.detail.failed")}
        requestId={
          examQuery.error instanceof ApiError
            ? examQuery.error.requestId
            : undefined
        }
        retryLabel={t("common.retry")}
        onRetry={() => void examQuery.refetch()}
      />
    );
  }
  const exam: Exam = examQuery.data;
  const results = resultsQuery.data?.items ?? [];
  const corrections = correctionsQuery.data?.items ?? [];
  const marks = gridQuery.data?.marks ?? [];

  async function changeStatus(
    status: "marks_entry" | "preview" | "published",
  ): Promise<void> {
    setBusy(true);
    setActionError(null);
    try {
      await updateExamStatus(exam.id, { status });
      toast.success(
        status === "published"
          ? t("exams.detail.published")
          : t("exams.detail.statusChanged"),
      );
      invalidate();
      await examQuery.refetch();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setActionError(t("exams.detail.conflict"));
      } else if (error instanceof ApiError) {
        setActionError(error.message);
      } else {
        setActionError(t("exams.common.failed"));
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitPublish(): Promise<void> {
    setPublishBusy(true);
    try {
      await updateExamStatus(exam.id, { status: "published" });
      toast.success(t("exams.detail.published"));
      setPublishOpen(false);
      invalidate();
      await examQuery.refetch();
    } catch (error) {
      setActionError(
        error instanceof ApiError ? error.message : t("exams.common.failed"),
      );
    } finally {
      setPublishBusy(false);
    }
  }

  function openCorrection(result: ResultRow): void {
    setCorrectionTarget(result);
    setCorrectionSubject(exam.subjects[0]?.id ?? "");
    const existing = marks.find(
      (mark) =>
        mark.studentId === result.studentId &&
        mark.examSubjectId === (exam.subjects[0]?.id ?? ""),
    );
    setCorrectionStatus(existing?.status ?? "present");
    setCorrectionMarks(existing?.marksObtained ?? "");
    setCorrectionReason("");
    setCorrectionError(null);
    setCorrectionFieldErrors({});
  }

  async function submitCorrection(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (correctionTarget === null) return;
    setCorrectionBusy(true);
    setCorrectionError(null);
    setCorrectionFieldErrors({});
    try {
      await correctResult(exam.id, correctionTarget.studentId, {
        examSubjectId: correctionSubject,
        status: correctionStatus,
        ...(correctionStatus === "present"
          ? { marksObtained: correctionMarks }
          : {}),
        reason: correctionReason,
      });
      toast.success(t("exams.detail.corrected"));
      setCorrectionTarget(null);
      invalidate();
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 422 &&
        error.fieldErrors
      ) {
        setCorrectionFieldErrors(error.fieldErrors);
      } else {
        setCorrectionError(
          error instanceof ApiError
            ? error.message
            : t("exams.detail.correctFailed"),
        );
      }
    } finally {
      setCorrectionBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/app/exams"
            className="text-sm text-primary hover:underline"
          >
            ← {t("exams.detail.back")}
          </Link>
          <h1 className="mt-2 text-2xl font-bold text-text">{exam.name}</h1>
          <p className="mt-1 text-text-muted">
            {exam.className} · {exam.academicYearName} · {exam.startsOn} →{" "}
            {exam.endsOn}
          </p>
        </div>
        <StatusBadge variant={statusVariant(exam.status)}>
          {t(`exams.status.${exam.status}`)}
        </StatusBadge>
      </div>

      {actionError ? <Alert variant="danger">{actionError}</Alert> : null}

      <div className="flex flex-wrap gap-2">
        {exam.status === "draft" ? (
          <Button
            type="button"
            loading={busy}
            onClick={() => void changeStatus("marks_entry")}
          >
            {t("exams.detail.openMarks")}
          </Button>
        ) : null}
        {exam.status === "marks_entry" ? (
          <>
            <Link
              href={`/app/exams/${exam.id}/marks`}
              className="inline-flex h-10 items-center rounded-md border border-border-strong px-4 text-sm font-medium text-text hover:bg-surface-2"
            >
              {t("exams.detail.marksEntry")}
            </Link>
            <Button
              type="button"
              loading={busy}
              onClick={() => void changeStatus("preview")}
            >
              {t("exams.detail.preview")}
            </Button>
          </>
        ) : null}
        {exam.status === "preview" ? (
          <>
            <Button
              type="button"
              variant="secondary"
              loading={busy}
              onClick={() => void changeStatus("marks_entry")}
            >
              {t("exams.detail.reopenMarks")}
            </Button>
            <Button type="button" onClick={() => setPublishOpen(true)}>
              {t("exams.detail.publish")}
            </Button>
          </>
        ) : null}
        {exam.status === "preview" || exam.status === "published" ? (
          <Link
            href={`/app/results?examId=${exam.id}`}
            className="inline-flex h-10 items-center rounded-md border border-border-strong px-4 text-sm font-medium text-text hover:bg-surface-2"
          >
            {t("exams.detail.previewResults")}
          </Link>
        ) : null}
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold text-text">
          {t("exams.detail.subjects")}
        </h2>
        {exam.subjects.length === 0 ? (
          <EmptyState title={t("exams.detail.noSubjects")} />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full text-sm">
              <caption className="sr-only">
                {t("exams.detail.subjects")}
              </caption>
              <thead className="bg-surface-2 text-left">
                <tr>
                  <th scope="col" className="px-3 py-2">
                    {t("exams.create.subject")}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right">
                    {t("exams.detail.maxMarks")}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right">
                    {t("exams.detail.passMarks")}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {t("exams.detail.examDate")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {exam.subjects.map((subject) => (
                  <tr key={subject.id} className="border-t border-border">
                    <td className="px-3 py-2">{subject.subjectName}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {subject.maxMarks}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {subject.passMarks}
                    </td>
                    <td className="px-3 py-2">{subject.examDate ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {exam.status === "preview" || exam.status === "published" ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold text-text">
            {t("exams.detail.resultsTitle")} · {exam.gradingScaleName}
          </h2>
          {resultsQuery.isLoading ? (
            <Skeleton variant="card" />
          ) : results.length === 0 ? (
            <EmptyState title={t("exams.results.empty")} />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-surface">
              <table className="w-full text-sm">
                <caption className="sr-only">
                  {t("exams.detail.resultsTitle")}
                </caption>
                <thead className="bg-surface-2 text-left">
                  <tr>
                    <th scope="col" className="px-3 py-2">
                      {t("exams.results.student")}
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
                    {exam.status === "published" ? (
                      <th scope="col" className="px-3 py-2">
                        {t("exams.common.actions")}
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {results.map((result) => (
                    <tr key={result.id} className="border-t border-border">
                      <td className="px-3 py-2">
                        {result.studentName}
                        <span className="block text-xs text-text-muted">
                          {result.studentCode}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {result.totalMarks}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {result.percentage}%
                      </td>
                      <td className="px-3 py-2">
                        {result.gradeLabel === "" ? "—" : result.gradeLabel}{" "}
                        <span className="text-xs text-text-muted">
                          ({result.gradePoint})
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {result.rank ?? "—"}
                      </td>
                      <td className="px-3 py-2">
                        <StatusBadge
                          variant={result.isPass ? "success" : "danger"}
                        >
                          {result.isPass
                            ? t("exams.results.pass")
                            : t("exams.results.fail")}
                        </StatusBadge>
                      </td>
                      {exam.status === "published" ? (
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            className="text-sm text-primary hover:underline"
                            onClick={() => openCorrection(result)}
                          >
                            {t("exams.detail.correct")}
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {exam.status === "published" ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold text-text">
            {t("exams.detail.correctionsTitle")}
          </h2>
          {corrections.length === 0 ? (
            <p className="text-sm text-text-muted">
              {t("exams.detail.correctionsEmpty")}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-surface">
              <table className="w-full text-sm">
                <caption className="sr-only">
                  {t("exams.detail.correctionsTitle")}
                </caption>
                <thead className="bg-surface-2 text-left">
                  <tr>
                    <th scope="col" className="px-3 py-2">
                      {t("exams.create.subject")}
                    </th>
                    <th scope="col" className="px-3 py-2">
                      {t("exams.detail.oldValue")}
                    </th>
                    <th scope="col" className="px-3 py-2">
                      {t("exams.detail.newValue")}
                    </th>
                    <th scope="col" className="px-3 py-2">
                      {t("exams.detail.correctReason")}
                    </th>
                    <th scope="col" className="px-3 py-2">
                      {t("exams.detail.correctedBy")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {corrections.map((correction) => (
                    <tr key={correction.id} className="border-t border-border">
                      <td className="px-3 py-2">{correction.subjectName}</td>
                      <td className="px-3 py-2 tabular-nums">
                        {correction.oldMarks ??
                          t(`exams.marks.status.${correction.oldStatus}`)}
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {correction.newMarks ??
                          t(`exams.marks.status.${correction.newStatus}`)}
                      </td>
                      <td className="px-3 py-2">{correction.reason}</td>
                      <td className="px-3 py-2">
                        {correction.correctedByName}
                        <span className="block text-xs text-text-muted">
                          {correction.createdAt.slice(0, 10)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      <ConfirmDialog
        open={publishOpen}
        onOpenChange={setPublishOpen}
        title={t("exams.detail.publishTitle")}
        description={t("exams.detail.publishBody")}
        confirmLabel={t("exams.detail.publishConfirm")}
        cancelLabel={t("exams.detail.publishCancel")}
        closeLabel={t("common.close")}
        loading={publishBusy}
        destructive
        onConfirm={() => void submitPublish()}
      />

      <Dialog
        open={correctionTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCorrectionTarget(null);
        }}
      >
        <DialogContent
          title={t("exams.detail.correctTitle")}
          description={t("exams.detail.correctDescription")}
          closeLabel={t("common.close")}
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => void submitCorrection(event)}
          >
            {correctionError ? (
              <Alert variant="danger">{correctionError}</Alert>
            ) : null}
            <p className="text-sm text-text-muted">
              {correctionTarget?.studentName} · {correctionTarget?.studentCode}
            </p>
            <Select
              id="correction-subject"
              label={t("exams.detail.correctSubject")}
              value={correctionSubject}
              onValueChange={(value) => {
                setCorrectionSubject(value);
                const existing = marks.find(
                  (mark) =>
                    mark.studentId === correctionTarget?.studentId &&
                    mark.examSubjectId === value,
                );
                setCorrectionStatus(existing?.status ?? "present");
                setCorrectionMarks(existing?.marksObtained ?? "");
              }}
              options={exam.subjects.map((subject) => ({
                value: subject.id,
                label: `${subject.subjectName} (${subject.maxMarks})`,
              }))}
              error={correctionFieldErrors.examSubjectId}
            />
            <Select
              id="correction-status"
              label={t("exams.detail.correctStatus")}
              value={correctionStatus}
              onValueChange={(value) =>
                setCorrectionStatus(value as MarkStatus)
              }
              options={[
                { value: "present", label: t("exams.marks.status.present") },
                { value: "absent", label: t("exams.marks.status.absent") },
                { value: "withheld", label: t("exams.marks.status.withheld") },
              ]}
            />
            {correctionStatus === "present" ? (
              <TextField
                id="correction-marks"
                label={t("exams.detail.correctMarks")}
                inputMode="decimal"
                value={correctionMarks}
                onChange={(event) => setCorrectionMarks(event.target.value)}
                error={correctionFieldErrors.marksObtained}
              />
            ) : null}
            <TextField
              id="correction-reason"
              label={t("exams.detail.correctReason")}
              value={correctionReason}
              maxLength={300}
              required
              onChange={(event) => setCorrectionReason(event.target.value)}
              error={correctionFieldErrors.reason}
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCorrectionTarget(null)}
              >
                {t("exams.detail.correctClose")}
              </Button>
              <Button type="submit" loading={correctionBusy}>
                {t("exams.detail.correctSubmit")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function ExamDetailPage() {
  return (
    <React.Suspense fallback={<Skeleton variant="card" />}>
      <ExamDetailView />
    </React.Suspense>
  );
}
