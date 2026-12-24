"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  useAcademicYears,
  useClasses,
  useSections,
  useSubjects,
} from "@/features/academics/api";
import { useMe } from "@/features/auth/api";
import {
  addTeacherAssignment,
  removeTeacherAssignment,
  setTeacherActive,
  useTeacher,
  useTeacherAssignments,
  useTeachersInvalidation,
} from "@/features/teachers/api";
import { ApiError } from "@/lib/api/client";

function TeacherDetailView() {
  const t = useTranslations();
  const params = useParams<{ id: string }>();
  const teacherId = params.id;
  const invalidate = useTeachersInvalidation();
  const { data: me } = useMe();
  const canWrite = me?.permissions.includes("teachers.write") === true;
  const teacherQuery = useTeacher(teacherId);
  const assignmentsQuery = useTeacherAssignments(teacherId);
  const yearsQuery = useAcademicYears({ pageSize: 100 });
  const classesQuery = useClasses({ pageSize: 100 });
  const sectionsQuery = useSections({ pageSize: 100 });
  const subjectsQuery = useSubjects({ pageSize: 100 });

  const [academicYearId, setAcademicYearId] = React.useState("");
  const [classId, setClassId] = React.useState("");
  const [sectionId, setSectionId] = React.useState("");
  const [subjectId, setSubjectId] = React.useState("");
  const [isClassTeacher, setIsClassTeacher] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [banner, setBanner] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  if (teacherQuery.isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton variant="text" />
        <Skeleton variant="card" />
      </div>
    );
  }
  if (teacherQuery.isError || teacherQuery.data === undefined) {
    return (
      <ErrorState
        title={t("teachers.detailTitle")}
        description={t("teachers.error")}
        requestId={
          teacherQuery.error instanceof ApiError
            ? teacherQuery.error.requestId
            : undefined
        }
        retryLabel={t("common.retry")}
        onRetry={() => void teacherQuery.refetch()}
      />
    );
  }
  const teacher = teacherQuery.data;

  const sectionOptions = (sectionsQuery.data?.items ?? [])
    .filter((section) => section.classId === classId)
    .map((section) => ({ value: section.id, label: section.name }));

  async function addAssignment(): Promise<void> {
    setErrors({});
    setBanner(null);
    setSaving(true);
    try {
      await addTeacherAssignment(teacher.id, {
        academicYearId,
        classId,
        ...(sectionId === "" ? {} : { sectionId }),
        ...(subjectId === "" ? {} : { subjectId }),
        isClassTeacher,
      });
      toast.success(t("teachers.assignments.added"));
      setSectionId("");
      setSubjectId("");
      setIsClassTeacher(false);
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
      setSaving(false);
    }
  }

  async function removeAssignment(assignmentId: string): Promise<void> {
    try {
      await removeTeacherAssignment(teacher.id, assignmentId);
      toast.success(t("teachers.assignments.removed"));
      await invalidate();
    } catch {
      toast.error(t("api.unexpected"));
    }
  }

  async function toggleActive(): Promise<void> {
    setBusy(true);
    try {
      await setTeacherActive(teacher.id, teacher.status !== "active");
      toast.success(
        teacher.status === "active"
          ? t("teachers.deactivated")
          : t("teachers.reactivated"),
      );
      setConfirmOpen(false);
      await invalidate();
    } catch {
      toast.error(t("api.unexpected"));
    } finally {
      setBusy(false);
    }
  }

  const assignments = assignmentsQuery.data?.items ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">{teacher.fullName}</h1>
          <p className="mt-1 font-mono text-text-muted">
            {teacher.employeeCode}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/app/teachers"
            className={buttonVariants({ variant: "secondary" })}
          >
            {t("teachers.backToList")}
          </Link>
          {canWrite ? (
            <Button variant="secondary" onClick={() => setConfirmOpen(true)}>
              {teacher.status === "active"
                ? t("teachers.deactivate")
                : t("teachers.reactivate")}
            </Button>
          ) : null}
        </div>
      </div>

      <Tabs defaultValue="profile">
        <TabsList>
          <TabsTrigger value="profile">
            {t("teachers.tabs.profile")}
          </TabsTrigger>
          <TabsTrigger value="assignments">
            {t("teachers.tabs.assignments")}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="profile">
          <section className="flex flex-col gap-4 rounded-lg border border-border p-4">
            <dl className="grid gap-4 sm:grid-cols-2">
              <div>
                <dt className="text-sm text-text-muted">
                  {t("teachers.columns.status")}
                </dt>
                <dd>
                  <StatusBadge
                    variant={
                      teacher.status === "active" ? "success" : "neutral"
                    }
                  >
                    {t(`teachers.status.${teacher.status}`)}
                  </StatusBadge>
                </dd>
              </div>
              <div>
                <dt className="text-sm text-text-muted">
                  {t("teachers.columns.phone")}
                </dt>
                <dd className="text-text">{teacher.phone ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-sm text-text-muted">
                  {t("teachers.columns.email")}
                </dt>
                <dd className="text-text">{teacher.email ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-sm text-text-muted">
                  {t("teachers.columns.joinedOn")}
                </dt>
                <dd className="text-text">{teacher.joinedOn ?? "—"}</dd>
              </div>
            </dl>
          </section>
        </TabsContent>
        <TabsContent value="assignments">
          <section className="flex flex-col gap-4 rounded-lg border border-border p-4">
            <h2 className="text-lg font-semibold text-text">
              {t("teachers.tabs.assignments")}
            </h2>
            {canWrite ? (
              <div className="flex flex-col gap-4 rounded-md border border-border p-3">
                {banner ? <Alert variant="danger">{banner}</Alert> : null}
                <div className="grid gap-4 sm:grid-cols-2">
                  <Select
                    id="assignment-year"
                    label={t("teachers.assignments.academicYear")}
                    value={academicYearId}
                    onValueChange={setAcademicYearId}
                    options={(yearsQuery.data?.items ?? []).map((year) => ({
                      value: year.id,
                      label: year.name,
                    }))}
                    placeholder={t("students.form.choose")}
                    emptyText={t("students.form.noOptions")}
                    error={errors.academicYearId}
                  />
                  <Select
                    id="assignment-class"
                    label={t("teachers.assignments.class")}
                    value={classId}
                    onValueChange={(value) => {
                      setClassId(value);
                      setSectionId("");
                    }}
                    options={(classesQuery.data?.items ?? []).map((klass) => ({
                      value: klass.id,
                      label: klass.name,
                    }))}
                    placeholder={t("students.form.choose")}
                    emptyText={t("students.form.noOptions")}
                    error={errors.classId}
                  />
                  <Select
                    id="assignment-section"
                    label={t("teachers.assignments.section")}
                    value={sectionId}
                    onValueChange={setSectionId}
                    options={sectionOptions}
                    placeholder={t("students.form.choose")}
                    emptyText={t("students.form.noOptions")}
                    error={errors.sectionId}
                  />
                  <Select
                    id="assignment-subject"
                    label={t("teachers.assignments.subject")}
                    value={subjectId}
                    onValueChange={setSubjectId}
                    options={(subjectsQuery.data?.items ?? []).map(
                      (subject) => ({
                        value: subject.id,
                        label: subject.name,
                      }),
                    )}
                    placeholder={t("students.form.choose")}
                    emptyText={t("students.form.noOptions")}
                    error={errors.subjectId}
                  />
                </div>
                <Checkbox
                  id="assignment-class-teacher"
                  label={t("teachers.assignments.classTeacher")}
                  checked={isClassTeacher}
                  onCheckedChange={(checked) =>
                    setIsClassTeacher(checked === true)
                  }
                />
                <div className="flex justify-end">
                  <Button
                    loading={saving}
                    disabled={academicYearId === "" || classId === ""}
                    onClick={() => void addAssignment()}
                  >
                    {t("teachers.assignments.add")}
                  </Button>
                </div>
              </div>
            ) : null}

            {assignmentsQuery.isLoading ? (
              <Skeleton variant="row" />
            ) : assignments.length === 0 ? (
              <p className="text-sm text-text-muted">
                {t("teachers.assignments.empty")}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {assignments.map((assignment) => (
                  <li
                    key={assignment.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm"
                  >
                    <span>
                      <span className="font-medium text-text">
                        {assignment.academicYearName} · {assignment.className}
                        {assignment.sectionName === null
                          ? ""
                          : ` · ${assignment.sectionName}`}
                        {assignment.subjectName === null
                          ? ""
                          : ` · ${assignment.subjectName}`}
                      </span>
                      {assignment.isClassTeacher
                        ? ` · ${t("teachers.assignments.classTeacher")}`
                        : ""}
                      {assignment.isActive
                        ? ""
                        : ` · ${t("teachers.status.inactive")}`}
                    </span>
                    {canWrite ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void removeAssignment(assignment.id)}
                      >
                        {t("teachers.assignments.remove")}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={
          teacher.status === "active"
            ? t("teachers.deactivateTitle")
            : t("teachers.reactivateTitle")
        }
        description={
          teacher.status === "active"
            ? t("teachers.deactivateDescription", { name: teacher.fullName })
            : t("teachers.reactivateDescription", { name: teacher.fullName })
        }
        confirmLabel={
          teacher.status === "active"
            ? t("teachers.deactivate")
            : t("teachers.reactivate")
        }
        cancelLabel={t("common.cancel")}
        onConfirm={() => void toggleActive()}
        loading={busy}
        destructive={teacher.status === "active"}
        closeLabel={t("common.close")}
      />
    </div>
  );
}

export default function TeacherDetailPage() {
  return (
    <React.Suspense fallback={null}>
      <TeacherDetailView />
    </React.Suspense>
  );
}
