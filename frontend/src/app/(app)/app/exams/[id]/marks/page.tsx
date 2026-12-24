"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { MarkStatus, MarksGrid } from "@sms/contracts/exams";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  saveMarks,
  useExamsInvalidation,
  useMarksGrid,
} from "@/features/exams/api";
import { ApiError } from "@/lib/api/client";
import { cn } from "@/lib/utils";

const MARK_STATUSES: readonly MarkStatus[] = ["present", "absent", "withheld"];

interface CellState {
  marks: string;
  status: MarkStatus;
}

type RowState = Record<string, CellState>;

interface GridDraft {
  key: string;
  rows: Record<string, RowState>;
  versions: Record<string, number>;
  dirty: Record<string, boolean>;
  conflicts: Record<string, boolean>;
}

function cellKey(studentId: string, examSubjectId: string): string {
  return `${studentId}:${examSubjectId}`;
}

function buildDraft(grid: MarksGrid): GridDraft {
  const rows: Record<string, RowState> = {};
  const versions: Record<string, number> = {};
  for (const student of grid.students) {
    const row: RowState = {};
    for (const subject of grid.subjects) {
      row[subject.id] = { marks: "", status: "present" };
    }
    rows[student.studentId] = row;
  }
  for (const mark of grid.marks) {
    const row = rows[mark.studentId];
    if (row === undefined) continue;
    if (row[mark.examSubjectId] === undefined) continue;
    row[mark.examSubjectId] = {
      marks: mark.marksObtained ?? "",
      status: mark.status,
    };
    versions[cellKey(mark.studentId, mark.examSubjectId)] = mark.version;
  }
  return {
    key: buildDraftKey(grid),
    rows,
    versions,
    dirty: {},
    conflicts: {},
  };
}

function exceedsMax(value: string, max: string): boolean {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return true;
  return parsed > Number(max);
}

function MarksGridView() {
  const t = useTranslations();
  const params = useParams<{ id: string }>();
  const examId = params.id;
  const invalidate = useExamsInvalidation();
  const gridQuery = useMarksGrid(examId);
  const [draft, setDraft] = React.useState<GridDraft | null>(null);
  const [savingRow, setSavingRow] = React.useState<string | null>(null);
  const [rowError, setRowError] = React.useState<string | null>(null);
  const tableRef = React.useRef<HTMLTableElement>(null);

  const grid = gridQuery.data;
  const current =
    grid !== undefined && draft !== null && draft.key === buildDraftKey(grid)
      ? draft
      : grid !== undefined
        ? buildDraft(grid)
        : null;

  if (gridQuery.isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton variant="text" />
        <Skeleton variant="card" />
      </div>
    );
  }
  if (gridQuery.isError || grid === undefined || current === null) {
    return (
      <ErrorState
        title={t("exams.marks.title")}
        description={t("exams.marks.failed")}
        requestId={
          gridQuery.error instanceof ApiError
            ? gridQuery.error.requestId
            : undefined
        }
        retryLabel={t("common.retry")}
        onRetry={() => void gridQuery.refetch()}
      />
    );
  }

  const gridData: MarksGrid = grid;
  const currentDraft: GridDraft = current;
  const editable = gridData.examStatus === "marks_entry";
  const rows = currentDraft.rows;

  function updateCell(
    studentId: string,
    subjectId: string,
    patch: Partial<CellState>,
  ): void {
    setDraft((previous) => {
      const base = previous ?? current;
      if (base === null) return previous;
      const studentRow = base.rows[studentId] ?? {};
      return {
        ...base,
        rows: {
          ...base.rows,
          [studentId]: {
            ...studentRow,
            [subjectId]: {
              ...(studentRow[subjectId] ?? { marks: "", status: "present" }),
              ...patch,
            },
          },
        },
        dirty: { ...base.dirty, [studentId]: true },
        conflicts: { ...base.conflicts, [studentId]: false },
      };
    });
  }

  function rowRows(studentId: string): Array<{
    examSubjectId: string;
    studentId: string;
    status: MarkStatus;
    marksObtained?: string;
    version?: number;
  }> {
    const row = rows[studentId] ?? {};
    const result: Array<{
      examSubjectId: string;
      studentId: string;
      status: MarkStatus;
      marksObtained?: string;
      version?: number;
    }> = [];
    for (const subject of gridData.subjects) {
      const cell = row[subject.id];
      if (cell === undefined) continue;
      const version = currentDraft.versions[cellKey(studentId, subject.id)];
      if (cell.status === "present") {
        if (cell.marks.trim() === "") continue;
        if (exceedsMax(cell.marks, subject.maxMarks)) continue;
        result.push({
          examSubjectId: subject.id,
          studentId,
          status: "present",
          marksObtained: cell.marks.trim(),
          ...(version === undefined ? {} : { version }),
        });
      } else {
        result.push({
          examSubjectId: subject.id,
          studentId,
          status: cell.status,
          ...(version === undefined ? {} : { version }),
        });
      }
    }
    return result;
  }

  async function saveRow(studentId: string): Promise<void> {
    const rowsToSave = rowRows(studentId);
    if (rowsToSave.length === 0) return;
    setSavingRow(studentId);
    setRowError(null);
    try {
      const result = await saveMarks(examId, { rows: rowsToSave });
      setDraft((previous) => {
        const base = previous ?? current;
        if (base === null) return previous;
        const versions = { ...base.versions };
        const studentRow = { ...(base.rows[studentId] ?? {}) };
        for (const saved of result.saved) {
          versions[cellKey(saved.studentId, saved.examSubjectId)] =
            saved.version;
          studentRow[saved.examSubjectId] = {
            marks: saved.marksObtained ?? "",
            status: saved.status,
          };
        }
        return {
          ...base,
          rows: { ...base.rows, [studentId]: studentRow },
          versions,
          dirty: { ...base.dirty, [studentId]: false },
        };
      });
      toast.success(t("exams.marks.saved"));
      invalidate();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setDraft((previous) => {
          const base = previous ?? current;
          if (base === null) return previous;
          return {
            ...base,
            conflicts: { ...base.conflicts, [studentId]: true },
          };
        });
        setRowError(t("exams.marks.rowConflict"));
      } else if (error instanceof ApiError && error.status === 422) {
        setRowError(
          Object.values(error.fieldErrors ?? {})[0] ??
            t("exams.marks.saveFailed"),
        );
      } else {
        setRowError(
          error instanceof ApiError
            ? error.message
            : t("exams.marks.saveFailed"),
        );
      }
    } finally {
      setSavingRow(null);
    }
  }

  function handleKeyDown(
    event: React.KeyboardEvent<HTMLInputElement>,
    rowIndex: number,
    colIndex: number,
  ): void {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const table = tableRef.current;
    if (table === null) return;
    const next = table.querySelector<HTMLInputElement>(
      `input[data-row="${rowIndex + 1}"][data-col="${colIndex}"]`,
    );
    if (next !== null) {
      next.focus();
      next.select();
    } else {
      const studentId = gridData.students[rowIndex]?.studentId;
      if (studentId !== undefined && currentDraft.dirty[studentId] === true) {
        void saveRow(studentId);
      }
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href={`/app/exams/${gridData.examId}`}
            className="text-sm text-primary hover:underline"
          >
            ← {t("exams.marks.back")}
          </Link>
          <h1 className="mt-2 text-2xl font-bold text-text">
            {t("exams.marks.title")} · {gridData.examName}
          </h1>
          <p className="mt-1 text-text-muted">
            {gridData.className} · {gridData.academicYearName} ·{" "}
            {gridData.gradingScaleName}
          </p>
        </div>
        <StatusBadge variant={editable ? "info" : "success"}>
          {t(`exams.status.${gridData.examStatus}`)}
        </StatusBadge>
      </div>

      {!editable ? (
        <Alert variant="info">{t("exams.marks.locked")}</Alert>
      ) : null}
      {rowError ? <Alert variant="warning">{rowError}</Alert> : null}

      {gridData.students.length === 0 ? (
        <EmptyState title={t("exams.marks.empty")} />
      ) : gridData.subjects.length === 0 ? (
        <EmptyState title={t("exams.marks.noSubjects")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table ref={tableRef} className="w-full text-sm">
            <caption className="sr-only">
              {t("exams.marks.title")} · {gridData.examName}
            </caption>
            <thead className="bg-surface-2 text-left">
              <tr>
                <th scope="col" className="px-3 py-2">
                  {t("exams.marks.student")}
                </th>
                {gridData.subjects.map((subject) => (
                  <th key={subject.id} scope="col" className="px-3 py-2">
                    {subject.subjectName}
                    <span className="block text-xs font-normal text-text-muted">
                      {t("exams.marks.max", { max: subject.maxMarks })}
                    </span>
                  </th>
                ))}
                <th scope="col" className="px-3 py-2">
                  {t("exams.common.actions")}
                </th>
              </tr>
            </thead>
            <tbody>
              {gridData.students.map((student, rowIndex) => {
                const conflict =
                  currentDraft.conflicts[student.studentId] === true;
                const studentRow = rows[student.studentId] ?? {};
                return (
                  <tr
                    key={student.studentId}
                    className={cn(
                      "border-t border-border",
                      conflict ? "bg-danger-subtle" : "",
                    )}
                  >
                    <th scope="row" className="px-3 py-2 text-left font-medium">
                      {student.rollNo === null ? "" : `${student.rollNo}. `}
                      {student.fullName}
                      <span className="block text-xs font-normal text-text-muted">
                        {student.studentCode}
                        {student.sectionName === null
                          ? ""
                          : ` · ${student.sectionName}`}
                      </span>
                    </th>
                    {gridData.subjects.map((subject, colIndex) => {
                      const cell = studentRow[subject.id] ?? {
                        marks: "",
                        status: "present",
                      };
                      const invalid =
                        cell.status === "present" &&
                        cell.marks.trim() !== "" &&
                        exceedsMax(cell.marks, subject.maxMarks);
                      const inputId = `mark-${student.studentId}-${subject.id}`;
                      const errorId = `${inputId}-error`;
                      return (
                        <td key={subject.id} className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <select
                              aria-label={`${student.fullName} ${subject.subjectName} ${t("exams.detail.correctStatus")}`}
                              className="h-9 rounded-md border border-border-strong bg-surface px-2 text-sm text-text"
                              value={cell.status}
                              disabled={!editable}
                              onChange={(event) =>
                                updateCell(student.studentId, subject.id, {
                                  status: event.target.value as MarkStatus,
                                })
                              }
                            >
                              {MARK_STATUSES.map((status) => (
                                <option key={status} value={status}>
                                  {t(`exams.marks.status.${status}`)}
                                </option>
                              ))}
                            </select>
                            <input
                              id={inputId}
                              data-row={rowIndex}
                              data-col={colIndex}
                              aria-label={`${student.fullName} ${subject.subjectName}`}
                              aria-invalid={invalid}
                              aria-describedby={invalid ? errorId : undefined}
                              inputMode="decimal"
                              autoComplete="off"
                              className={cn(
                                "h-9 w-20 rounded-md border bg-surface px-2 text-right tabular-nums text-text",
                                invalid
                                  ? "border-danger"
                                  : "border-border-strong",
                              )}
                              value={cell.marks}
                              disabled={!editable || cell.status !== "present"}
                              onChange={(event) =>
                                updateCell(student.studentId, subject.id, {
                                  marks: event.target.value,
                                })
                              }
                              onBlur={() => {
                                if (
                                  editable &&
                                  currentDraft.dirty[student.studentId] ===
                                    true &&
                                  !conflict
                                ) {
                                  void saveRow(student.studentId);
                                }
                              }}
                              onKeyDown={(event) =>
                                handleKeyDown(event, rowIndex, colIndex)
                              }
                            />
                          </div>
                          {invalid ? (
                            <p
                              id={errorId}
                              className="mt-1 text-xs text-danger"
                              aria-live="polite"
                            >
                              {t("exams.marks.invalid", {
                                max: subject.maxMarks,
                              })}
                            </p>
                          ) : null}
                        </td>
                      );
                    })}
                    <td className="px-3 py-2">
                      {conflict ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setDraft(null);
                            void gridQuery.refetch();
                          }}
                        >
                          {t("exams.marks.reloadRow")}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={
                            !editable ||
                            currentDraft.dirty[student.studentId] !== true ||
                            savingRow === student.studentId
                          }
                          loading={savingRow === student.studentId}
                          onClick={() => void saveRow(student.studentId)}
                        >
                          {t("exams.marks.saveRow")}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function buildDraftKey(grid: MarksGrid): string {
  return `${grid.examId}:${grid.marks
    .map((mark) => `${mark.id}:${mark.version}`)
    .join(",")}`;
}

export default function MarksGridPage() {
  return (
    <React.Suspense fallback={<Skeleton variant="card" />}>
      <MarksGridView />
    </React.Suspense>
  );
}
