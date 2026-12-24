"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type {
  AttendanceRosterEntry,
  AttendanceSessionDetail,
  AttendanceStatus,
} from "@sms/contracts";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { useClasses, useSections, useSubjects } from "@/features/academics/api";
import {
  finalizeAttendanceSession,
  openAttendanceSession,
  putAttendanceRecords,
} from "@/features/attendance/api";
import {
  AttendanceCountsBar,
  AttendanceStatusControl,
  TOUCH_TARGET_CLASS,
} from "@/features/attendance/ui";
import { ApiError } from "@/lib/api/client";

interface LocalState {
  status: AttendanceStatus;
  note: string;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function initialStates(
  roster: readonly AttendanceRosterEntry[],
): Record<string, LocalState> {
  const next: Record<string, LocalState> = {};
  for (const entry of roster) {
    next[entry.studentId] = {
      status: entry.status ?? "present",
      note: entry.note ?? "",
    };
  }
  return next;
}

function liveCounts(states: Record<string, LocalState>): {
  present: number;
  absent: number;
  late: number;
  excused: number;
} {
  const counts = { present: 0, absent: 0, late: 0, excused: 0 };
  for (const state of Object.values(states)) counts[state.status] += 1;
  return counts;
}

function TakeAttendanceView() {
  const t = useTranslations();
  const router = useRouter();
  const classesQuery = useClasses({ pageSize: 100 });
  const sectionsQuery = useSections({ pageSize: 100 });
  const subjectsQuery = useSubjects({ pageSize: 100 });

  const [sessionDate, setSessionDate] = React.useState(todayIso());
  const [classId, setClassId] = React.useState("");
  const [sectionId, setSectionId] = React.useState("");
  const [subjectId, setSubjectId] = React.useState("none");
  const [periodNo, setPeriodNo] = React.useState("");

  const [session, setSession] = React.useState<AttendanceSessionDetail | null>(
    null,
  );
  const [states, setStates] = React.useState<Record<string, LocalState>>({});
  const [stepError, setStepError] = React.useState<string | null>(null);
  const [starting, setStarting] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  const [retryVisible, setRetryVisible] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [openedExisting, setOpenedExisting] = React.useState(false);

  const classOptions = (classesQuery.data?.items ?? []).map((item) => ({
    value: item.id,
    label: item.name,
  }));
  const sectionOptions = (sectionsQuery.data?.items ?? [])
    .filter((section) => classId === "" || section.classId === classId)
    .map((section) => ({ value: section.id, label: section.name }));
  const subjectOptions = [
    { value: "none", label: t("attendance.step1.subjectNone") },
    ...(subjectsQuery.data?.items ?? []).map((subject) => ({
      value: subject.id,
      label: subject.name,
    })),
  ];

  async function start(): Promise<void> {
    setStepError(null);
    setStarting(true);
    try {
      const parsedPeriod = periodNo.trim() === "" ? undefined : Number(periodNo);
      const detail = await openAttendanceSession({
        classId,
        sectionId,
        sessionDate,
        ...(subjectId === "none" ? {} : { subjectId }),
        ...(parsedPeriod === undefined || Number.isNaN(parsedPeriod)
          ? {}
          : { periodNo: parsedPeriod }),
      });
      setSession(detail);
      setStates(initialStates(detail.roster));
      setDirty(false);
      setRetryVisible(false);
      setOpenedExisting(detail.counts.total > 0);
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors) {
        const first = Object.values(error.fieldErrors)[0];
        setStepError(first ?? t("attendance.step1.error"));
      } else {
        setStepError(t("attendance.step1.error"));
      }
    } finally {
      setStarting(false);
    }
  }

  function recordsPayload(): {
    records: {
      studentId: string;
      status: AttendanceStatus;
      note?: string;
    }[];
  } {
    if (session === null) return { records: [] };
    return {
      records: session.roster.map((entry) => {
        const state = states[entry.studentId];
        const note = state?.note.trim() ?? "";
        return {
          studentId: entry.studentId,
          status: state?.status ?? "present",
          ...(note === "" ? {} : { note }),
        };
      }),
    };
  }

  async function saveDraft(): Promise<boolean> {
    if (session === null) return false;
    setSaving(true);
    try {
      const updated = await putAttendanceRecords(session.id, recordsPayload());
      setSession(updated);
      setStates(initialStates(updated.roster));
      setDirty(false);
      setRetryVisible(false);
      toast.success(t("attendance.roster.saved"));
      return true;
    } catch (error) {
      if (error instanceof ApiError && !error.network) {
        toast.error(error.message || t("api.unexpected"));
      } else {
        // Network failure: keep local edits and show the retry banner.
        setRetryVisible(true);
      }
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function finalize(): Promise<void> {
    if (session === null) return;
    setSaving(true);
    try {
      const updated = await putAttendanceRecords(session.id, recordsPayload());
      await finalizeAttendanceSession(updated.id);
      setConfirmOpen(false);
      toast.success(t("attendance.roster.finalized"));
      router.push(`/app/attendance/sessions/${session.id}`);
    } catch (error) {
      setConfirmOpen(false);
      if (error instanceof ApiError && !error.network) {
        toast.error(error.message || t("api.unexpected"));
      } else {
        setRetryVisible(true);
      }
    } finally {
      setSaving(false);
    }
  }

  const counts = liveCounts(states);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-text">
          {t("attendance.takeTitle")}
        </h1>
        <Link
          href="/app/attendance"
          className={buttonVariants({ size: "sm", variant: "ghost" })}
        >
          {t("attendance.backToList")}
        </Link>
      </div>

      <section className="rounded-lg border border-border bg-surface p-4 md:p-6">
        <h2 className="text-lg font-semibold text-text">
          {t("attendance.step1.title")}
        </h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <TextField
            id="attendance-take-date"
            label={t("attendance.step1.date")}
            type="date"
            value={sessionDate}
            onChange={(event) => setSessionDate(event.target.value)}
            disabled={session !== null}
          />
          <Select
            id="attendance-take-class"
            label={t("attendance.step1.class")}
            value={classId}
            onValueChange={(value) => {
              setClassId(value);
              setSectionId("");
            }}
            options={classOptions}
            placeholder={t("attendance.step1.chooseClass")}
            disabled={session !== null}
          />
          <Select
            id="attendance-take-section"
            label={t("attendance.step1.section")}
            value={sectionId}
            onValueChange={setSectionId}
            options={sectionOptions}
            placeholder={t("attendance.step1.chooseSection")}
            disabled={session !== null}
          />
          <Select
            id="attendance-take-subject"
            label={t("attendance.step1.subject")}
            value={subjectId}
            onValueChange={setSubjectId}
            options={subjectOptions}
            disabled={session !== null}
          />
          <TextField
            id="attendance-take-period"
            label={t("attendance.step1.period")}
            type="number"
            min={0}
            max={20}
            value={periodNo}
            onChange={(event) => setPeriodNo(event.target.value)}
            disabled={session !== null}
          />
        </div>
        {stepError === null ? null : (
          <Alert variant="danger" className="mt-4">
            {stepError}
          </Alert>
        )}
        {session === null ? (
          <div className="mt-4">
            <Button
              onClick={() => void start()}
              loading={starting}
              disabled={classId === "" || sectionId === "" || sessionDate === ""}
              className={TOUCH_TARGET_CLASS}
            >
              {starting ? t("attendance.step1.starting") : t("attendance.step1.start")}
            </Button>
          </div>
        ) : null}
      </section>

      {session === null ? null : (
        <section className="rounded-lg border border-border bg-surface p-4 md:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-text">
                {t("attendance.roster.title")}
              </h2>
              <p className="mt-1 text-sm text-text-muted">
                {session.sessionDate} · {session.className} ·{" "}
                {session.sectionName}
                {session.subjectName === null ? "" : ` · ${session.subjectName}`}
              </p>
            </div>
            <Button
              variant="secondary"
              className={TOUCH_TARGET_CLASS}
              onClick={() => {
                setStates((current) => {
                  const next: Record<string, LocalState> = {};
                  for (const entry of session.roster) {
                    const existing = current[entry.studentId];
                    next[entry.studentId] = {
                      status: "present",
                      note: existing?.note ?? "",
                    };
                  }
                  return next;
                });
                setDirty(true);
              }}
            >
              {t("attendance.roster.markAllPresent")}
            </Button>
          </div>

          <div className="mt-3">
            <AttendanceCountsBar counts={counts} />
          </div>

          {openedExisting ? (
            <Alert variant="info" className="mt-3">
              {t("attendance.roster.sessionOpened")}
            </Alert>
          ) : null}

          {retryVisible ? (
            <Alert
              variant="danger"
              className="mt-3"
              action={
                <Button
                  variant="secondary"
                  loading={saving}
                  onClick={() => void saveDraft()}
                >
                  {t("attendance.roster.retry")}
                </Button>
              }
            >
              {t("attendance.roster.retryMessage")}
            </Alert>
          ) : null}

          {session.roster.length === 0 ? (
            <p className="mt-4 text-sm text-text-muted">
              {t("attendance.roster.empty")}
            </p>
          ) : (
            <ul className="mt-4 flex flex-col gap-3">
              {session.roster.map((entry) => {
                const state = states[entry.studentId] ?? {
                  status: "present" as AttendanceStatus,
                  note: "",
                };
                return (
                  <li
                    key={entry.studentId}
                    className="flex flex-col gap-3 rounded-md border border-border p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-medium text-text">{entry.fullName}</p>
                        <p className="text-xs text-text-muted">
                          {t("attendance.roster.roll")}{" "}
                          {entry.rollNo ?? "—"} · {entry.studentCode}
                        </p>
                      </div>
                      <AttendanceStatusControl
                        value={state.status}
                        studentName={entry.fullName}
                        onChange={(next) => {
                          setStates((current) => ({
                            ...current,
                            [entry.studentId]: { ...state, status: next },
                          }));
                          setDirty(true);
                        }}
                      />
                    </div>
                    <TextField
                      id={`attendance-note-${entry.studentId}`}
                      label={t("attendance.roster.note")}
                      placeholder={t("attendance.roster.notePlaceholder")}
                      value={state.note}
                      onChange={(event) => {
                        const value = event.target.value;
                        setStates((current) => ({
                          ...current,
                          [entry.studentId]: { ...state, note: value },
                        }));
                        setDirty(true);
                      }}
                    />
                  </li>
                );
              })}
            </ul>
          )}

          <div className="mt-6 flex flex-wrap gap-3">
            <Button
              variant="secondary"
              className={TOUCH_TARGET_CLASS}
              loading={saving}
              disabled={session.roster.length === 0}
              onClick={() => void saveDraft()}
            >
              {saving ? t("attendance.roster.saving") : t("attendance.roster.saveDraft")}
            </Button>
            {session.status === "draft" ? (
              <Button
                className={TOUCH_TARGET_CLASS}
                disabled={session.roster.length === 0 || saving}
                onClick={() => setConfirmOpen(true)}
              >
                {t("attendance.roster.finalize")}
              </Button>
            ) : null}
            {dirty ? (
              <span className="self-center text-xs text-text-muted" role="status">
                {t("attendance.roster.unsaved")}
              </span>
            ) : null}
          </div>
        </section>
      )}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("attendance.roster.finalizeTitle")}
        description={t("attendance.roster.finalizeDescription")}
        confirmLabel={t("attendance.roster.finalize")}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        loading={saving}
        onConfirm={() => void finalize()}
      />
    </div>
  );
}

export default function TakeAttendancePage() {
  return (
    <React.Suspense fallback={null}>
      <TakeAttendanceView />
    </React.Suspense>
  );
}
