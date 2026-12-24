"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Avatar } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMe } from "@/features/auth/api";
import {
  setStudentActive,
  setStudentPhoto,
  useStudent,
  useStudentEnrollments,
  useStudentsInvalidation,
} from "@/features/students/api";
import { ApiError, API_BASE_URL } from "@/lib/api/client";
import { uploadFileWithProgress } from "@/lib/api/upload";

function DetailView() {
  const t = useTranslations();
  const params = useParams<{ id: string }>();
  const studentId = params.id;
  const invalidate = useStudentsInvalidation();
  const { data: me } = useMe();
  const canWrite = me?.permissions.includes("students.write") === true;
  const studentQuery = useStudent(studentId);
  const enrollmentsQuery = useStudentEnrollments(studentId);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const fileInput = React.useRef<HTMLInputElement | null>(null);

  if (studentQuery.isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton variant="text" />
        <Skeleton variant="card" />
      </div>
    );
  }
  if (studentQuery.isError || studentQuery.data === undefined) {
    return (
      <ErrorState
        title={t("students.detailTitle")}
        description={t("students.error")}
        requestId={
          studentQuery.error instanceof ApiError
            ? studentQuery.error.requestId
            : undefined
        }
        retryLabel={t("common.retry")}
        onRetry={() => void studentQuery.refetch()}
      />
    );
  }
  const student = studentQuery.data;

  async function toggleActive(): Promise<void> {
    setBusy(true);
    try {
      await setStudentActive(student.id, student.status !== "active");
      toast.success(
        student.status === "active"
          ? t("students.deactivated")
          : t("students.reactivated"),
      );
      setConfirmOpen(false);
      await invalidate();
    } catch (error) {
      toast.error(
        error instanceof ApiError && error.status === 409
          ? error.message || t("api.conflict")
          : t("api.unexpected"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function onPhotoPicked(
    event: React.ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    setUploading(true);
    try {
      const uploaded = await uploadFileWithProgress(file, {
        kind: "profile_photo",
        linkedEntityType: "student",
        linkedEntityId: student.id,
      });
      await setStudentPhoto(student.id, uploaded.id);
      toast.success(t("students.photoUpdated"));
      await invalidate();
    } catch {
      toast.error(t("api.unexpected"));
    } finally {
      setUploading(false);
    }
  }

  const photoSrc =
    student.photoFileId === null
      ? undefined
      : `${API_BASE_URL}/files/${student.photoFileId}/content?variant=256`;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar name={student.fullName} src={photoSrc} size="lg" />
          <div>
            <h1 className="text-2xl font-bold text-text">{student.fullName}</h1>
            <p className="mt-1 font-mono text-text-muted">
              {student.studentCode}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/app/students"
            className={buttonVariants({ variant: "secondary" })}
          >
            {t("students.backToList")}
          </Link>
          {canWrite ? (
            <>
              <Link
                href={`/app/students/${student.id}/edit`}
                className={buttonVariants({ variant: "secondary" })}
              >
                {t("students.edit")}
              </Link>
              <Button variant="secondary" onClick={() => setConfirmOpen(true)}>
                {student.status === "active"
                  ? t("students.deactivate")
                  : t("students.reactivate")}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">
            {t("students.tabs.overview")}
          </TabsTrigger>
          <TabsTrigger value="enrollments">
            {t("students.tabs.enrollments")}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <section className="flex flex-col gap-4 rounded-lg border border-border p-4">
            <dl className="grid gap-4 sm:grid-cols-2">
              <div>
                <dt className="text-sm text-text-muted">
                  {t("students.form.dateOfBirth")}
                </dt>
                <dd className="text-text">{student.dateOfBirth ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-sm text-text-muted">
                  {t("students.form.gender")}
                </dt>
                <dd className="text-text">
                  {t(`students.gender.${student.gender}`)}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-text-muted">
                  {t("students.columns.status")}
                </dt>
                <dd>
                  <StatusBadge
                    variant={
                      student.status === "active" ? "success" : "neutral"
                    }
                  >
                    {t(`students.status.${student.status}`)}
                  </StatusBadge>
                </dd>
              </div>
              <div>
                <dt className="text-sm text-text-muted">
                  {t("students.form.admittedOn")}
                </dt>
                <dd className="text-text">{student.admittedOn ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-sm text-text-muted">
                  {t("students.form.phone")}
                </dt>
                <dd className="text-text">{student.phone ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-sm text-text-muted">
                  {t("students.form.address")}
                </dt>
                <dd className="text-text">{student.address ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-sm text-text-muted">
                  {t("students.form.class")}
                </dt>
                <dd className="text-text">
                  {student.currentEnrollment === null
                    ? "—"
                    : `${student.currentEnrollment.className}${
                        student.currentEnrollment.sectionName === null
                          ? ""
                          : ` · ${student.currentEnrollment.sectionName}`
                      } · ${student.currentEnrollment.academicYearName}`}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-text-muted">
                  {t("students.form.rollNo")}
                </dt>
                <dd className="text-text">
                  {student.currentEnrollment?.rollNo ?? "—"}
                </dd>
              </div>
            </dl>

            <div>
              <h2 className="text-lg font-semibold text-text">
                {t("students.form.guardians")}
              </h2>
              {student.guardians.length === 0 ? (
                <p className="text-sm text-text-muted">
                  {t("students.form.noGuardians")}
                </p>
              ) : (
                <ul className="mt-2 flex flex-col gap-2">
                  {student.guardians.map((guardian) => (
                    <li
                      key={guardian.guardianId}
                      className="rounded-md border border-border px-3 py-2 text-sm"
                    >
                      <span className="font-medium text-text">
                        {guardian.fullName}
                      </span>{" "}
                      <span className="text-text-muted">
                        {guardian.relation}
                        {guardian.phone === null ? "" : ` · ${guardian.phone}`}
                        {guardian.isPrimary
                          ? ` · ${t("students.form.primaryGuardian")}`
                          : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {canWrite ? (
              <div className="flex flex-wrap items-center gap-3">
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(event) => void onPhotoPicked(event)}
                />
                <Button
                  variant="secondary"
                  loading={uploading}
                  onClick={() => fileInput.current?.click()}
                >
                  {t("students.uploadPhoto")}
                </Button>
              </div>
            ) : null}
          </section>
        </TabsContent>
        <TabsContent value="enrollments">
          <section className="flex flex-col gap-3 rounded-lg border border-border p-4">
            <h2 className="text-lg font-semibold text-text">
              {t("students.tabs.enrollments")}
            </h2>
            {enrollmentsQuery.isLoading ? (
              <Skeleton variant="row" />
            ) : enrollmentsQuery.isError ? (
              <ErrorState
                title={t("students.tabs.enrollments")}
                description={t("students.error")}
                retryLabel={t("common.retry")}
                onRetry={() => void enrollmentsQuery.refetch()}
              />
            ) : (enrollmentsQuery.data?.items.length ?? 0) === 0 ? (
              <p className="text-sm text-text-muted">
                {t("students.noEnrollments")}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">
                    {t("students.tabs.enrollments")}
                  </caption>
                  <thead className="bg-surface-2 text-text-muted">
                    <tr>
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t("students.form.academicYear")}
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t("students.form.class")}
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t("students.form.section")}
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t("students.form.rollNo")}
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">
                        {t("students.columns.status")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(enrollmentsQuery.data?.items ?? []).map((enrollment) => (
                      <tr
                        key={enrollment.enrollmentId}
                        className="border-t border-border"
                      >
                        <td className="px-4 py-2">
                          {enrollment.academicYearName}
                        </td>
                        <td className="px-4 py-2">{enrollment.className}</td>
                        <td className="px-4 py-2">
                          {enrollment.sectionName ?? "—"}
                        </td>
                        <td className="px-4 py-2">
                          {enrollment.rollNo ?? "—"}
                        </td>
                        <td className="px-4 py-2">
                          <StatusBadge
                            variant={
                              enrollment.status === "active"
                                ? "success"
                                : "neutral"
                            }
                          >
                            {t(
                              `students.enrollmentStatus.${enrollment.status}`,
                            )}
                          </StatusBadge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={
          student.status === "active"
            ? t("students.deactivateTitle")
            : t("students.reactivateTitle")
        }
        description={
          student.status === "active"
            ? t("students.deactivateDescription", { name: student.fullName })
            : t("students.reactivateDescription", { name: student.fullName })
        }
        confirmLabel={
          student.status === "active"
            ? t("students.deactivate")
            : t("students.reactivate")
        }
        cancelLabel={t("common.cancel")}
        onConfirm={() => void toggleActive()}
        loading={busy}
        destructive={student.status === "active"}
        closeLabel={t("common.close")}
      />
    </div>
  );
}

export default function StudentDetailPage() {
  return (
    <React.Suspense fallback={null}>
      <DetailView />
    </React.Suspense>
  );
}
