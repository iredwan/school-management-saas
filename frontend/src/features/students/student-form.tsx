"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import type {
  CreateStudentInput,
  DuplicateSuspect,
  Student,
  UpdateStudentInput,
} from "@sms/contracts/students";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import {
  useAcademicYears,
  useClasses,
  useSections,
} from "@/features/academics/api";
import {
  createStudent,
  duplicateSuspects,
  updateStudent,
  useStudentsInvalidation,
} from "@/features/students/api";
import { ApiError } from "@/lib/api/client";

const GENDER_OPTIONS = ["unspecified", "male", "female", "other"] as const;

export interface GuardianDraft {
  readonly key: string;
  readonly guardianId?: string;
  readonly fullName: string;
  readonly phone: string;
  readonly email: string;
  readonly address: string;
  readonly relation: string;
  readonly isPrimary: boolean;
}

export interface StudentFormState {
  readonly fullName: string;
  readonly dateOfBirth: string;
  readonly gender: "unspecified" | "male" | "female" | "other";
  readonly phone: string;
  readonly address: string;
  readonly admittedOn: string;
  readonly guardians: readonly GuardianDraft[];
  readonly academicYearId: string;
  readonly classId: string;
  readonly sectionId: string;
  readonly rollNo: string;
}

export function emptyStudentForm(): StudentFormState {
  return {
    fullName: "",
    dateOfBirth: "",
    gender: "unspecified",
    phone: "",
    address: "",
    admittedOn: "",
    guardians: [],
    academicYearId: "",
    classId: "",
    sectionId: "",
    rollNo: "",
  };
}

export function studentToForm(student: Student): StudentFormState {
  return {
    fullName: student.fullName,
    dateOfBirth: student.dateOfBirth ?? "",
    gender: student.gender,
    phone: student.phone ?? "",
    address: student.address ?? "",
    admittedOn: student.admittedOn ?? "",
    guardians: student.guardians.map((guardian, index) => ({
      key: `${guardian.guardianId}-${index}`,
      guardianId: guardian.guardianId,
      fullName: guardian.fullName,
      phone: guardian.phone ?? "",
      email: guardian.email ?? "",
      address: guardian.address ?? "",
      relation: guardian.relation,
      isPrimary: guardian.isPrimary,
    })),
    academicYearId: student.currentEnrollment?.academicYearId ?? "",
    classId: student.currentEnrollment?.classId ?? "",
    sectionId: student.currentEnrollment?.sectionId ?? "",
    rollNo:
      student.currentEnrollment?.rollNo === null ||
      student.currentEnrollment?.rollNo === undefined
        ? ""
        : String(student.currentEnrollment.rollNo),
  };
}

export interface StudentFormProps {
  readonly mode: "create" | "edit";
  readonly studentId?: string;
  readonly version?: number;
  readonly initial: StudentFormState;
  readonly onSaved: (student: Student) => void;
}

export function StudentForm({
  mode,
  studentId,
  version,
  initial,
  onSaved,
}: StudentFormProps) {
  const t = useTranslations();
  const router = useRouter();
  const [form, setForm] = React.useState<StudentFormState>(initial);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [banner, setBanner] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [suspects, setSuspects] = React.useState<DuplicateSuspect[] | null>(
    null,
  );
  const invalidate = useStudentsInvalidation();

  const yearsQuery = useAcademicYears({ pageSize: 100 });
  const classesQuery = useClasses({ pageSize: 100 });
  const sectionsQuery = useSections({ pageSize: 100 });

  const yearOptions = (yearsQuery.data?.items ?? []).map((year) => ({
    value: year.id,
    label: year.name,
  }));
  const classOptions = (classesQuery.data?.items ?? []).map((klass) => ({
    value: klass.id,
    label: klass.name,
  }));
  const sectionOptions = (sectionsQuery.data?.items ?? [])
    .filter((section) => section.classId === form.classId)
    .map((section) => ({
      value: section.id,
      label: `${section.name} (${section.className})`,
    }));

  function patch(next: Partial<StudentFormState>): void {
    setForm((prev) => ({ ...prev, ...next }));
  }

  function patchGuardian(key: string, next: Partial<GuardianDraft>): void {
    setForm((prev) => ({
      ...prev,
      guardians: prev.guardians.map((guardian) =>
        guardian.key === key ? { ...guardian, ...next } : guardian,
      ),
    }));
  }

  function addGuardian(): void {
    setForm((prev) => ({
      ...prev,
      guardians: [
        ...prev.guardians,
        {
          key: `new-${Date.now()}-${prev.guardians.length}`,
          fullName: "",
          phone: "",
          email: "",
          address: "",
          relation: "",
          isPrimary: prev.guardians.length === 0,
        },
      ],
    }));
  }

  function removeGuardian(key: string): void {
    setForm((prev) => ({
      ...prev,
      guardians: prev.guardians.filter((guardian) => guardian.key !== key),
    }));
  }

  function validate(): boolean {
    const next: Record<string, string> = {};
    if (form.fullName.trim().length === 0) {
      next.fullName = t("students.form.errors.fullName");
    }
    if (form.dateOfBirth !== "" && form.dateOfBirth >= todayIso()) {
      next.dateOfBirth = t("students.form.errors.dateOfBirth");
    }
    for (const guardian of form.guardians) {
      if (guardian.fullName.trim().length === 0) {
        next.guardians = t("students.form.errors.guardianName");
      }
      if (guardian.relation.trim().length === 0) {
        next.guardians = t("students.form.errors.guardianRelation");
      }
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  function guardiansPayload(): CreateStudentInput["guardians"] {
    return form.guardians
      .filter((guardian) => guardian.fullName.trim().length > 0)
      .map((guardian) => ({
        fullName: guardian.fullName.trim(),
        ...(guardian.phone.trim() === ""
          ? {}
          : { phone: guardian.phone.trim() }),
        ...(guardian.email.trim() === ""
          ? {}
          : { email: guardian.email.trim() }),
        ...(guardian.address.trim() === ""
          ? {}
          : { address: guardian.address.trim() }),
        relation: guardian.relation.trim(),
        isPrimary: guardian.isPrimary,
      }));
  }

  function enrollmentPayload(): CreateStudentInput["enrollment"] {
    if (form.academicYearId === "" || form.classId === "") return undefined;
    return {
      academicYearId: form.academicYearId,
      classId: form.classId,
      ...(form.sectionId === "" ? {} : { sectionId: form.sectionId }),
      ...(form.rollNo === "" ? {} : { rollNo: Number(form.rollNo) }),
    };
  }

  async function submit(confirmDuplicate: boolean): Promise<void> {
    setSaving(true);
    setBanner(null);
    try {
      if (mode === "create") {
        if (
          !confirmDuplicate &&
          (form.dateOfBirth !== "" || guardiansPayload()?.length)
        ) {
          const firstPhone = form.guardians.find((g) => g.phone.trim() !== "");
          const found = await duplicateSuspects({
            fullName: form.fullName.trim(),
            ...(form.dateOfBirth === ""
              ? {}
              : { dateOfBirth: form.dateOfBirth }),
            ...(firstPhone === undefined
              ? {}
              : { guardianPhone: firstPhone.phone.trim() }),
          });
          if (found.items.length > 0) {
            setSuspects(found.items);
            return;
          }
        }
        const payload: CreateStudentInput = {
          fullName: form.fullName.trim(),
          gender: form.gender,
          ...(form.dateOfBirth === "" ? {} : { dateOfBirth: form.dateOfBirth }),
          ...(form.phone.trim() === "" ? {} : { phone: form.phone.trim() }),
          ...(form.address.trim() === ""
            ? {}
            : { address: form.address.trim() }),
          ...(form.admittedOn === "" ? {} : { admittedOn: form.admittedOn }),
          ...(confirmDuplicate ? { confirmDuplicate: true } : {}),
          ...(guardiansPayload() === undefined
            ? {}
            : { guardians: guardiansPayload() }),
          ...(enrollmentPayload() === undefined
            ? {}
            : { enrollment: enrollmentPayload() }),
        };
        const created = await createStudent(payload);
        toast.success(t("students.created"));
        setSuspects(null);
        await invalidate();
        onSaved(created);
      } else {
        const payload: UpdateStudentInput = {
          version: version ?? 1,
          fullName: form.fullName.trim(),
          gender: form.gender,
          dateOfBirth: form.dateOfBirth === "" ? null : form.dateOfBirth,
          phone: form.phone.trim() === "" ? null : form.phone.trim(),
          address: form.address.trim() === "" ? null : form.address.trim(),
          admittedOn: form.admittedOn === "" ? null : form.admittedOn,
          guardians: form.guardians
            .filter((guardian) => guardian.fullName.trim().length > 0)
            .map((guardian) => ({
              ...(guardian.guardianId === undefined
                ? {}
                : { guardianId: guardian.guardianId }),
              fullName: guardian.fullName.trim(),
              ...(guardian.phone.trim() === ""
                ? {}
                : { phone: guardian.phone.trim() }),
              ...(guardian.email.trim() === ""
                ? {}
                : { email: guardian.email.trim() }),
              ...(guardian.address.trim() === ""
                ? {}
                : { address: guardian.address.trim() }),
              relation: guardian.relation.trim(),
              isPrimary: guardian.isPrimary,
            })),
        };
        const updated = await updateStudent(studentId ?? "", payload);
        toast.success(t("students.saved"));
        await invalidate();
        onSaved(updated);
      }
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 422 && error.fieldErrors) {
          setErrors(error.fieldErrors);
        } else if (error.status === 409) {
          setBanner(error.message || t("api.conflict"));
        } else if (error.status === 403) {
          setBanner(t("api.noPermission"));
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

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (!validate()) return;
        void submit(false);
      }}
    >
      {banner ? <Alert variant="danger">{banner}</Alert> : null}

      <section className="flex flex-col gap-4 rounded-lg border border-border p-4">
        <h2 className="text-lg font-semibold text-text">
          {t("students.form.basic")}
        </h2>
        <TextField
          id="student-full-name"
          label={t("students.form.fullName")}
          value={form.fullName}
          onChange={(event) => patch({ fullName: event.target.value })}
          error={errors.fullName}
          maxLength={150}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id="student-dob"
            label={t("students.form.dateOfBirth")}
            type="date"
            value={form.dateOfBirth}
            onChange={(event) => patch({ dateOfBirth: event.target.value })}
            error={errors.dateOfBirth}
          />
          <Select
            id="student-gender"
            label={t("students.form.gender")}
            value={form.gender}
            onValueChange={(value) =>
              patch({ gender: value as StudentFormState["gender"] })
            }
            options={GENDER_OPTIONS.map((gender) => ({
              value: gender,
              label: t(`students.gender.${gender}`),
            }))}
          />
          <TextField
            id="student-phone"
            label={t("students.form.phone")}
            value={form.phone}
            onChange={(event) => patch({ phone: event.target.value })}
            error={errors.phone}
          />
          <TextField
            id="student-admitted"
            label={t("students.form.admittedOn")}
            type="date"
            value={form.admittedOn}
            onChange={(event) => patch({ admittedOn: event.target.value })}
          />
        </div>
        <TextField
          id="student-address"
          label={t("students.form.address")}
          value={form.address}
          onChange={(event) => patch({ address: event.target.value })}
          error={errors.address}
        />
      </section>

      <section className="flex flex-col gap-4 rounded-lg border border-border p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-text">
            {t("students.form.guardians")}
          </h2>
          <Button size="sm" variant="secondary" onClick={addGuardian}>
            <Plus aria-hidden="true" className="size-4" />
            {t("students.form.addGuardian")}
          </Button>
        </div>
        {errors.guardians ? (
          <Alert variant="danger">{errors.guardians}</Alert>
        ) : null}
        {form.guardians.length === 0 ? (
          <p className="text-sm text-text-muted">
            {t("students.form.noGuardians")}
          </p>
        ) : (
          <ul className="flex flex-col gap-4">
            {form.guardians.map((guardian, index) => (
              <li
                key={guardian.key}
                className="flex flex-col gap-3 rounded-md border border-border p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium text-text">
                    {t("students.form.guardianNumber", { number: index + 1 })}
                  </p>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => removeGuardian(guardian.key)}
                    aria-label={t("students.form.removeGuardian")}
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </Button>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    id={`guardian-name-${guardian.key}`}
                    label={t("students.form.guardianName")}
                    value={guardian.fullName}
                    onChange={(event) =>
                      patchGuardian(guardian.key, {
                        fullName: event.target.value,
                      })
                    }
                  />
                  <TextField
                    id={`guardian-relation-${guardian.key}`}
                    label={t("students.form.relation")}
                    value={guardian.relation}
                    onChange={(event) =>
                      patchGuardian(guardian.key, {
                        relation: event.target.value,
                      })
                    }
                  />
                  <TextField
                    id={`guardian-phone-${guardian.key}`}
                    label={t("students.form.guardianPhone")}
                    value={guardian.phone}
                    onChange={(event) =>
                      patchGuardian(guardian.key, { phone: event.target.value })
                    }
                  />
                </div>
                <Checkbox
                  id={`guardian-primary-${guardian.key}`}
                  label={t("students.form.primaryGuardian")}
                  checked={guardian.isPrimary}
                  onCheckedChange={(checked) =>
                    patchGuardian(guardian.key, {
                      isPrimary: checked === true,
                    })
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      {mode === "create" ? (
        <section className="flex flex-col gap-4 rounded-lg border border-border p-4">
          <h2 className="text-lg font-semibold text-text">
            {t("students.form.enrollment")}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              id="student-year"
              label={t("students.form.academicYear")}
              value={form.academicYearId}
              onValueChange={(value) => patch({ academicYearId: value })}
              options={yearOptions}
              placeholder={t("students.form.choose")}
              emptyText={t("students.form.noOptions")}
              error={errors.academicYearId}
            />
            <Select
              id="student-class"
              label={t("students.form.class")}
              value={form.classId}
              onValueChange={(value) =>
                patch({ classId: value, sectionId: "" })
              }
              options={classOptions}
              placeholder={t("students.form.choose")}
              emptyText={t("students.form.noOptions")}
              error={errors.classId}
            />
            <Select
              id="student-section"
              label={t("students.form.section")}
              value={form.sectionId}
              onValueChange={(value) => patch({ sectionId: value })}
              options={sectionOptions}
              placeholder={t("students.form.choose")}
              emptyText={t("students.form.noOptions")}
              error={errors.sectionId}
            />
            <TextField
              id="student-roll"
              label={t("students.form.rollNo")}
              type="number"
              value={form.rollNo}
              onChange={(event) => patch({ rollNo: event.target.value })}
              error={errors.rollNo}
            />
          </div>
        </section>
      ) : null}

      <div className="flex flex-wrap justify-end gap-3">
        <Button variant="secondary" onClick={() => router.back()}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" loading={saving}>
          {t("common.save")}
        </Button>
      </div>

      <Dialog
        open={suspects !== null}
        onOpenChange={(open) => {
          if (!open) setSuspects(null);
        }}
      >
        <DialogContent
          title={t("students.duplicate.title")}
          closeLabel={t("common.close")}
        >
          <p className="text-sm text-text-muted">
            {t("students.duplicate.description")}
          </p>
          <ul className="flex flex-col gap-2 text-sm">
            {(suspects ?? []).map((suspect) => (
              <li
                key={suspect.id}
                className="rounded-md border border-border px-3 py-2"
              >
                <span className="font-medium text-text">
                  {suspect.fullName}
                </span>{" "}
                <span className="text-text-muted">
                  ({suspect.studentCode}
                  {suspect.dateOfBirth === null
                    ? ""
                    : ` · ${suspect.dateOfBirth}`}
                  {suspect.guardianPhone === null
                    ? ""
                    : ` · ${suspect.guardianPhone}`}
                  )
                </span>
              </li>
            ))}
          </ul>
          <div className="flex justify-end gap-3">
            <DialogClose asChild>
              <Button variant="secondary">{t("common.cancel")}</Button>
            </DialogClose>
            <Button loading={saving} onClick={() => void submit(true)}>
              {t("students.duplicate.confirm")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </form>
  );
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
