"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type {
  AttendanceRosterEntry,
  AttendanceSessionDetail,
  AttendanceStatus,
} from "@sms/contracts";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/dialog";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import { useMe } from "@/features/auth/api";
import {
  finalizeAttendanceSession,
  putAttendanceRecords,
  reopenAttendanceSession,
  useAttendanceInvalidation,
  useAttendanceSession,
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

function statesFromRoster(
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

function statusVariant(
  status: AttendanceSessionDetail["status"],
): "neutral" | "success" | "danger" {
  if (status === "finalized") return "success";
  if (status === "cancelled") return "danger";
  return "neutral";
}

function SessionDetailView() {
  const t = useTranslations();
  const params = useParams<{ id: string }>();
  const sessionId = params.id;
  const invalidate = useAttendanceInvalidation();
  const { data: me } = useMe();
  const canWrite = me?.permissions.includes("attendance.write") === true;
  const canFinalize = me?.permissions.includes("attendance.finalize") === true;
  const activeMembership = me?.memberships.find(
    (membership) => membership.schoolId === me.activeSchoolId,
  );
  const isAdmin = activeMembership?.role === "school_admin";

  const sessionQuery = useAttendanceSession(sessionId);
  const [draft, setDraft] = React.useState<{
    version: string;
    states: Record<string, LocalState>;
  }>({ version: "", states: {} });
  const [mountedAt] = React.useState(() => Date.now());
  const [reason, setReason] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [finalizing, setFinalizing] = React.useState(false);
  const [confirmFinalize, setConfirmFinalize] = React.useState(false);
  const [reopenOpen, setReopenOpen] = React.useState(false);
  const [reopenReason, setReopenReason] = React.useState("");
  const [reopening, setReopening] = React.useState(false);
  const [reopenError, setReopenError] = React.useState<string | null>(null);

  const session = sessionQuery.data;
  if (sessionQuery.isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton variant="text" />
        <Skeleton variant="card" />
      </div>
    );
  }
  if (sessionQuery.isError || session === undefined) {
    return (
      <ErrorState
        title={t("attendance.detailTitle")}
        description={t("attendance.detail.error")}
        requestId={
          sessionQuery.error instanceof ApiError
            ? sessionQuery.error.requestId
            : undefined
        }
        retryLabel={t("common.retry")}
        onRetry={() => void sessionQuery.refetch()}
      />
    );
  }

  const editable = session.canEdit && canWrite;
  const windowEnded =
    session.editWindowEndsAt === null ||
    mountedAt > Date.parse(session.editWindowEndsAt);
  const needsReason = session.status === "finalized" && windowEnded;
  // Local edits are tied to the server version: a refetch after save starts
  // from the fresh server rows again.
  const sessionVersion = `${session.id}:${session.version}`;
  const states =
    draft.version === sessionVersion
      ? draft.states
      : statesFromRoster(session.roster);
  const updateStates = (
    updater: (
      current: Record<string, LocalState>,
    ) => Record<string, LocalState>,
  ): void => {
    setDraft({ version: sessionVersion, states: updater(states) });
  };
  const counts = { present: 0, absent: 0, late: 0, excused: 0 };
  for (const state of Object.values(states)) counts[state.status] += 1;

  async function save(): Promise<void> {
    if (session === undefined) return;
    setSaving(true);
    try {
      await putAttendanceRecords(session.id, {
        records: session.roster.map((entry) => {
          const state = states[entry.studentId];
          const note = state?.note.trim() ?? "";
          return {
            studentId: entry.studentId,
            status: state?.status ?? "present",
            ...(note === "" ? {} : { note }),
          };
        }),
        ...(needsReason && reason.trim() !== ""
          ? { reason: reason.trim() }
          : {}),
      });
      toast.success(t("attendance.detail.saved"));
      await invalidate();
      await sessionQuery.refetch();
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : t("api.unexpected"),
      );
    } finally {
      setSaving(false);
    }
  }

  async function finalize(): Promise<void> {
    if (session === undefined) return;
    setFinalizing(true);
    try {
      await finalizeAttendanceSession(session.id);
      setConfirmFinalize(false);
      toast.success(t("attendance.detail.finalized"));
      await invalidate();
      await sessionQuery.refetch();
    } catch (error) {
      setConfirmFinalize(false);
      toast.error(
        error instanceof ApiError ? error.message : t("api.unexpected"),
      );
    } finally {
      setFinalizing(false);
    }
  }

  async function reopen(): Promise<void> {
    if (session === undefined) return;
    setReopenError(null);
    setReopening(true);
    try {
      await reopenAttendanceSession(session.id, reopenReason.trim());
      setReopenOpen(false);
      setReopenReason("");
      toast.success(t("attendance.detail.reopened"));
      await invalidate();
      await sessionQuery.refetch();
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors?.reason) {
        setReopenError(error.fieldErrors.reason);
      } else {
        setReopenError(
          error instanceof ApiError ? error.message : t("api.unexpected"),
        );
      }
    } finally {
      setReopening(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {t("attendance.detailTitle")}
          </h1>
          <p className="mt-1 text-text-muted">
            {session.sessionDate} · {session.className} · {session.sectionName}
            {session.subjectName === null ? "" : ` · ${session.subjectName}`}
            {session.periodNo === null
              ? ""
              : ` · ${t("attendance.period", { period: session.periodNo })}`}
          </p>
        </div>
        <Link
          href="/app/attendance"
          className={buttonVariants({ size: "sm", variant: "ghost" })}
        >
          {t("attendance.backToList")}
        </Link>
      </div>

      <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 md:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge variant={statusVariant(session.status)}>
            {t(`attendance.status.${session.status}`)}
          </StatusBadge>
          <span className="text-sm text-text-muted">
            {t("attendance.detail.takenBy")}: {session.takenByName}
          </span>
          {session.finalizedAt === null ? null : (
            <span className="text-sm text-text-muted">
              {t("attendance.detail.finalizedBy")}:{" "}
              {session.finalizedByName ?? "—"} ·{" "}
              {session.finalizedAt.slice(0, 10)}
            </span>
          )}
        </div>
        {session.editWindowEndsAt === null ? null : (
          <p className="text-sm text-text-muted">
            {windowEnded
              ? t("attendance.detail.editWindowEnded")
              : `${t("attendance.detail.editWindow")}: ${session.editWindowEndsAt.slice(0, 16).replace("T", " ")}`}
          </p>
        )}
        {session.reopenedReason === null ? null : (
          <Alert variant="info">
            {t("attendance.detail.reopenedReason", {
              reason: session.reopenedReason,
            })}
          </Alert>
        )}
        {session.status === "finalized" && !session.canEdit ? (
          <Alert variant="warning">{t("attendance.detail.readOnly")}</Alert>
        ) : null}
        <div>
          <AttendanceCountsBar counts={counts} />
        </div>
      </section>

      <section className="rounded-lg border border-border bg-surface p-4 md:p-6">
        <h2 className="text-lg font-semibold text-text">
          {t("attendance.roster.title")}
        </h2>

        {session.roster.length === 0 ? (
          <p className="mt-3 text-sm text-text-muted">
            {t("attendance.roster.empty")}
          </p>
        ) : (
          <ul className="mt-4 flex flex-col gap-3">
            {session.roster.map((entry) => {
              const state = states[entry.studentId] ?? {
                status: entry.status ?? ("present" as AttendanceStatus),
                note: entry.note ?? "",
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
                        {t("attendance.roster.roll")} {entry.rollNo ?? "—"} ·{" "}
                        {entry.studentCode}
                      </p>
                    </div>
                    {editable ? (
                      <AttendanceStatusControl
                        value={state.status}
                        studentName={entry.fullName}
                        onChange={(next) =>
                          updateStates((current) => ({
                            ...current,
                            [entry.studentId]: { ...state, status: next },
                          }))
                        }
                      />
                    ) : (
                      <StatusBadge
                        variant={
                          state.status === "present"
                            ? "success"
                            : state.status === "absent"
                              ? "danger"
                              : state.status === "late"
                                ? "warning"
                                : "info"
                        }
                      >
                        {t(`attendance.statusLabel.${state.status}`)}
                      </StatusBadge>
                    )}
                  </div>
                  {editable ? (
                    <TextField
                      id={`attendance-detail-note-${entry.studentId}`}
                      label={t("attendance.roster.note")}
                      placeholder={t("attendance.roster.notePlaceholder")}
                      value={state.note}
                      onChange={(event) =>
                        updateStates((current) => ({
                          ...current,
                          [entry.studentId]: {
                            ...state,
                            note: event.target.value,
                          },
                        }))
                      }
                    />
                  ) : state.note.trim() === "" ? null : (
                    <p className="text-sm text-text-muted">
                      {t("attendance.roster.note")}: {state.note}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {editable && needsReason ? (
          <div className="mt-4">
            <TextField
              id="attendance-edit-reason"
              label={t("attendance.detail.reason")}
              placeholder={t("attendance.detail.reasonPlaceholder")}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        ) : null}

        <div className="mt-6 flex flex-wrap gap-3">
          {editable ? (
            <Button
              variant="secondary"
              className={TOUCH_TARGET_CLASS}
              loading={saving}
              disabled={session.roster.length === 0}
              onClick={() => void save()}
            >
              {t("attendance.detail.saveChanges")}
            </Button>
          ) : null}
          {session.status === "draft" && canFinalize ? (
            <Button
              className={TOUCH_TARGET_CLASS}
              disabled={session.roster.length === 0}
              onClick={() => setConfirmFinalize(true)}
            >
              {t("attendance.detail.finalize")}
            </Button>
          ) : null}
          {session.status === "finalized" && isAdmin ? (
            <Button
              variant="secondary"
              className={TOUCH_TARGET_CLASS}
              onClick={() => setReopenOpen(true)}
            >
              {t("attendance.detail.reopen")}
            </Button>
          ) : null}
        </div>
      </section>

      <ConfirmDialog
        open={confirmFinalize}
        onOpenChange={setConfirmFinalize}
        title={t("attendance.roster.finalizeTitle")}
        description={t("attendance.roster.finalizeDescription")}
        confirmLabel={t("attendance.roster.finalize")}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        loading={finalizing}
        onConfirm={() => void finalize()}
      />

      <Dialog open={reopenOpen} onOpenChange={setReopenOpen}>
        <DialogContent
          title={t("attendance.detail.reopenTitle")}
          description={t("attendance.roster.finalizeDescription")}
          closeLabel={t("common.close")}
          footer={
            <>
              <Button variant="secondary" onClick={() => setReopenOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button
                loading={reopening}
                disabled={reopenReason.trim().length < 3}
                onClick={() => void reopen()}
              >
                {t("attendance.detail.reopenConfirm")}
              </Button>
            </>
          }
        >
          <TextField
            id="attendance-reopen-reason"
            label={t("attendance.detail.reopenReason")}
            placeholder={t("attendance.detail.reopenReasonPlaceholder")}
            value={reopenReason}
            error={reopenError ?? undefined}
            onChange={(event) => setReopenReason(event.target.value)}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function AttendanceSessionPage() {
  return (
    <React.Suspense fallback={null}>
      <SessionDetailView />
    </React.Suspense>
  );
}
