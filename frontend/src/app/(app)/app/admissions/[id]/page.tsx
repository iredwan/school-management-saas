"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TextField } from "@/components/ui/text-field";
import { useClasses, useSections } from "@/features/academics/api";
import {
  transitionAdmission,
  useAdmission,
  useAdmissionsInvalidation,
} from "@/features/admissions/api";
import { ApiError } from "@/lib/api/client";

function statusVariant(
  status: string,
): "neutral" | "info" | "warning" | "success" | "danger" {
  if (status === "approved") return "success";
  if (status === "rejected") return "danger";
  if (status === "under_review") return "warning";
  if (status === "submitted") return "info";
  return "neutral";
}

function AdmissionDetailView() {
  const t = useTranslations();
  const params = useParams<{ id: string }>();
  const id = params.id;
  const invalidate = useAdmissionsInvalidation();
  const query = useAdmission(id);
  const classesQuery = useClasses({ pageSize: 100 });
  const sectionsQuery = useSections({ pageSize: 100 });

  const [approveOpen, setApproveOpen] = React.useState(false);
  const [rejectOpen, setRejectOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [banner, setBanner] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [classId, setClassId] = React.useState("");
  const [sectionId, setSectionId] = React.useState("");
  const [rollNo, setRollNo] = React.useState("");
  const [note, setNote] = React.useState("");

  if (query.isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton variant="text" />
        <Skeleton variant="card" />
      </div>
    );
  }
  if (query.isError || query.data === undefined) {
    return (
      <ErrorState
        title={t("admissions.detailTitle")}
        description={t("admissions.error")}
        requestId={
          query.error instanceof ApiError ? query.error.requestId : undefined
        }
        retryLabel={t("common.retry")}
        onRetry={() => void query.refetch()}
      />
    );
  }
  const application = query.data;

  function openApprove(): void {
    setBanner(null);
    setErrors({});
    setClassId(application.targetClassId);
    setSectionId(application.targetSectionId ?? "");
    setRollNo("");
    setNote("");
    setApproveOpen(true);
  }

  async function runTransition(
    to: "submitted" | "under_review" | "approved" | "rejected",
    extra: {
      decisionNote?: string;
      placement?: { classId?: string; sectionId?: string; rollNo?: number };
    } = {},
  ): Promise<void> {
    setBusy(true);
    setBanner(null);
    setErrors({});
    try {
      await transitionAdmission(application.id, {
        to,
        ...(extra.decisionNote === undefined
          ? {}
          : { decisionNote: extra.decisionNote }),
        ...(extra.placement === undefined
          ? {}
          : { placement: extra.placement }),
      });
      toast.success(t(`admissions.toasts.${to}`));
      setApproveOpen(false);
      setRejectOpen(false);
      await invalidate();
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 422 && error.fieldErrors) {
          setErrors(error.fieldErrors);
        } else if (error.status === 409) {
          setBanner(error.message || t("api.conflict"));
        } else {
          setBanner(t("api.unexpected"));
        }
      } else {
        setBanner(t("api.unexpected"));
      }
    } finally {
      setBusy(false);
    }
  }

  const sectionOptions = (sectionsQuery.data?.items ?? [])
    .filter(
      (section) => section.classId === (classId || application.targetClassId),
    )
    .map((section) => ({ value: section.id, label: section.name }));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {application.applicantName}
          </h1>
          <p className="mt-1 font-mono text-text-muted">
            {application.applicationNo}
          </p>
        </div>
        <Link
          href="/app/admissions"
          className={buttonVariants({ variant: "secondary" })}
        >
          {t("admissions.backToList")}
        </Link>
      </div>

      {banner ? <Alert variant="danger">{banner}</Alert> : null}

      <section className="flex flex-col gap-4 rounded-lg border border-border p-4">
        <div className="flex items-center gap-3">
          <StatusBadge variant={statusVariant(application.status)}>
            {t(`admissions.status.${application.status}`)}
          </StatusBadge>
          {application.studentId === null ? null : (
            <Link
              href={`/app/students/${application.studentId}`}
              className="text-sm text-primary underline"
            >
              {t("admissions.openStudent")}
            </Link>
          )}
        </div>
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-text-muted">
              {t("students.form.dateOfBirth")}
            </dt>
            <dd className="text-text">{application.dateOfBirth ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-sm text-text-muted">
              {t("students.form.gender")}
            </dt>
            <dd className="text-text">
              {t(`students.gender.${application.gender}`)}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-text-muted">
              {t("students.form.guardianName")}
            </dt>
            <dd className="text-text">{application.guardianName}</dd>
          </div>
          <div>
            <dt className="text-sm text-text-muted">
              {t("students.form.guardianPhone")}
            </dt>
            <dd className="text-text">{application.guardianPhone}</dd>
          </div>
          <div>
            <dt className="text-sm text-text-muted">
              {t("admissions.form.guardianEmail")}
            </dt>
            <dd className="text-text">{application.guardianEmail ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-sm text-text-muted">
              {t("admissions.form.previousSchool")}
            </dt>
            <dd className="text-text">{application.previousSchool ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-sm text-text-muted">
              {t("admissions.columns.target")}
            </dt>
            <dd className="text-text">
              {application.targetClassName}
              {application.targetSectionName === null
                ? ""
                : ` · ${application.targetSectionName}`}{" "}
              · {application.targetAcademicYearName}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-text-muted">
              {t("admissions.decisionNote")}
            </dt>
            <dd className="text-text">{application.decisionNote ?? "—"}</dd>
          </div>
        </dl>

        <div className="flex flex-wrap gap-3">
          {application.status === "draft" ? (
            <Button
              loading={busy}
              onClick={() => void runTransition("submitted")}
            >
              {t("admissions.actions.submit")}
            </Button>
          ) : null}
          {application.status === "submitted" ? (
            <Button
              loading={busy}
              onClick={() => void runTransition("under_review")}
            >
              {t("admissions.actions.review")}
            </Button>
          ) : null}
          {application.status === "under_review" ? (
            <>
              <Button onClick={openApprove}>
                {t("admissions.actions.approve")}
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setBanner(null);
                  setErrors({});
                  setNote("");
                  setRejectOpen(true);
                }}
              >
                {t("admissions.actions.reject")}
              </Button>
            </>
          ) : null}
        </div>
      </section>

      <Dialog open={approveOpen} onOpenChange={setApproveOpen}>
        <DialogContent
          title={t("admissions.actions.approve")}
          closeLabel={t("common.close")}
        >
          <div className="flex flex-col gap-4">
            <p className="text-sm text-text-muted">
              {t("admissions.approveDescription")}
            </p>
            <Select
              id="approve-class"
              label={t("students.form.class")}
              value={classId}
              onValueChange={(value) => {
                setClassId(value);
                setSectionId("");
              }}
              options={(classesQuery.data?.items ?? []).map((klass) => ({
                value: klass.id,
                label: klass.name,
              }))}
              error={errors.targetClassId}
            />
            <Select
              id="approve-section"
              label={t("students.form.section")}
              value={sectionId}
              onValueChange={setSectionId}
              options={sectionOptions}
              placeholder={t("students.form.choose")}
              emptyText={t("students.form.noOptions")}
              error={errors.targetSectionId}
            />
            <TextField
              id="approve-roll"
              label={t("students.form.rollNo")}
              type="number"
              value={rollNo}
              onChange={(event) => setRollNo(event.target.value)}
              error={errors.rollNo}
            />
            <TextField
              id="approve-note"
              label={t("admissions.decisionNote")}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              error={errors.decisionNote}
            />
            <div className="flex justify-end gap-3">
              <DialogClose asChild>
                <Button variant="secondary">{t("common.cancel")}</Button>
              </DialogClose>
              <Button
                loading={busy}
                onClick={() =>
                  void runTransition("approved", {
                    ...(note.trim() === ""
                      ? {}
                      : { decisionNote: note.trim() }),
                    placement: {
                      ...(classId === "" ? {} : { classId }),
                      ...(sectionId === "" ? {} : { sectionId }),
                      ...(rollNo === "" ? {} : { rollNo: Number(rollNo) }),
                    },
                  })
                }
              >
                {t("admissions.actions.approve")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {rejectOpen ? (
        <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
          <DialogContent
            title={t("admissions.actions.reject")}
            closeLabel={t("common.close")}
          >
            <div className="flex flex-col gap-4">
              <TextField
                id="reject-note"
                label={t("admissions.decisionNote")}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                error={errors.decisionNote}
              />
              <div className="flex justify-end gap-3">
                <DialogClose asChild>
                  <Button variant="secondary">{t("common.cancel")}</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  loading={busy}
                  onClick={() => {
                    if (note.trim().length === 0) {
                      setErrors({
                        decisionNote: t("admissions.form.errors.note"),
                      });
                      return;
                    }
                    void runTransition("rejected", {
                      decisionNote: note.trim(),
                    });
                  }}
                >
                  {t("admissions.actions.reject")}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

export default function AdmissionDetailPage() {
  return (
    <React.Suspense fallback={null}>
      <AdmissionDetailView />
    </React.Suspense>
  );
}
