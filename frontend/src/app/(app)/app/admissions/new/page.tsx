"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import {
  useAcademicYears,
  useClasses,
  useSections,
} from "@/features/academics/api";
import { createAdmission } from "@/features/admissions/api";
import { ApiError } from "@/lib/api/client";

const GENDERS = ["unspecified", "male", "female", "other"] as const;

export default function NewAdmissionPage() {
  const t = useTranslations();
  const router = useRouter();
  const yearsQuery = useAcademicYears({ pageSize: 100 });
  const classesQuery = useClasses({ pageSize: 100 });
  const sectionsQuery = useSections({ pageSize: 100 });

  const [applicantName, setApplicantName] = React.useState("");
  const [dateOfBirth, setDateOfBirth] = React.useState("");
  const [gender, setGender] =
    React.useState<(typeof GENDERS)[number]>("unspecified");
  const [guardianName, setGuardianName] = React.useState("");
  const [guardianPhone, setGuardianPhone] = React.useState("");
  const [guardianEmail, setGuardianEmail] = React.useState("");
  const [previousSchool, setPreviousSchool] = React.useState("");
  const [targetAcademicYearId, setTargetAcademicYearId] = React.useState("");
  const [targetClassId, setTargetClassId] = React.useState("");
  const [targetSectionId, setTargetSectionId] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [banner, setBanner] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const sectionOptions = (sectionsQuery.data?.items ?? [])
    .filter((section) => section.classId === targetClassId)
    .map((section) => ({ value: section.id, label: section.name }));

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setErrors({});
    setBanner(null);
    setSaving(true);
    try {
      const created = await createAdmission({
        applicantName: applicantName.trim(),
        guardianName: guardianName.trim(),
        guardianPhone: guardianPhone.trim(),
        targetAcademicYearId,
        targetClassId,
        gender,
        ...(dateOfBirth === "" ? {} : { dateOfBirth }),
        ...(guardianEmail.trim() === ""
          ? {}
          : { guardianEmail: guardianEmail.trim() }),
        ...(previousSchool.trim() === ""
          ? {}
          : { previousSchool: previousSchool.trim() }),
        ...(targetSectionId === "" ? {} : { targetSectionId }),
      });
      router.push(`/app/admissions/${created.id}`);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 422 && error.fieldErrors) {
          setErrors(error.fieldErrors);
        } else if (error.status === 403) {
          setBanner(t("api.noPermission"));
        } else {
          setBanner(error.message || t("api.unexpected"));
        }
      } else {
        setBanner(t("api.unexpected"));
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {t("admissions.new")}
          </h1>
          <p className="mt-1 text-text-muted">
            {t("admissions.newDescription")}
          </p>
        </div>
        <Link
          href="/app/admissions"
          className={buttonVariants({ variant: "secondary" })}
        >
          {t("admissions.backToList")}
        </Link>
      </div>

      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => void submit(event)}
      >
        {banner ? <Alert variant="danger">{banner}</Alert> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id="admission-applicant"
            label={t("admissions.form.applicantName")}
            value={applicantName}
            onChange={(event) => setApplicantName(event.target.value)}
            error={errors.applicantName}
            maxLength={150}
          />
          <TextField
            id="admission-dob"
            label={t("students.form.dateOfBirth")}
            type="date"
            value={dateOfBirth}
            onChange={(event) => setDateOfBirth(event.target.value)}
            error={errors.dateOfBirth}
          />
          <Select
            id="admission-gender"
            label={t("students.form.gender")}
            value={gender}
            onValueChange={(value) =>
              setGender(value as (typeof GENDERS)[number])
            }
            options={GENDERS.map((value) => ({
              value,
              label: t(`students.gender.${value}`),
            }))}
          />
          <TextField
            id="admission-previous-school"
            label={t("admissions.form.previousSchool")}
            value={previousSchool}
            onChange={(event) => setPreviousSchool(event.target.value)}
            error={errors.previousSchool}
          />
          <TextField
            id="admission-guardian-name"
            label={t("students.form.guardianName")}
            value={guardianName}
            onChange={(event) => setGuardianName(event.target.value)}
            error={errors.guardianName}
          />
          <TextField
            id="admission-guardian-phone"
            label={t("students.form.guardianPhone")}
            value={guardianPhone}
            onChange={(event) => setGuardianPhone(event.target.value)}
            error={errors.guardianPhone}
          />
          <TextField
            id="admission-guardian-email"
            label={t("admissions.form.guardianEmail")}
            type="email"
            value={guardianEmail}
            onChange={(event) => setGuardianEmail(event.target.value)}
            error={errors.guardianEmail}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            id="admission-year"
            label={t("students.form.academicYear")}
            value={targetAcademicYearId}
            onValueChange={setTargetAcademicYearId}
            options={(yearsQuery.data?.items ?? []).map((year) => ({
              value: year.id,
              label: year.name,
            }))}
            placeholder={t("students.form.choose")}
            emptyText={t("students.form.noOptions")}
            error={errors.targetAcademicYearId}
          />
          <Select
            id="admission-class"
            label={t("students.form.class")}
            value={targetClassId}
            onValueChange={(value) => {
              setTargetClassId(value);
              setTargetSectionId("");
            }}
            options={(classesQuery.data?.items ?? []).map((klass) => ({
              value: klass.id,
              label: klass.name,
            }))}
            placeholder={t("students.form.choose")}
            emptyText={t("students.form.noOptions")}
            error={errors.targetClassId}
          />
          <Select
            id="admission-section"
            label={t("students.form.section")}
            value={targetSectionId}
            onValueChange={setTargetSectionId}
            options={sectionOptions}
            placeholder={t("students.form.choose")}
            emptyText={t("students.form.noOptions")}
            error={errors.targetSectionId}
          />
        </div>
        <div className="flex justify-end gap-3">
          <Link
            href="/app/admissions"
            className={buttonVariants({ variant: "secondary" })}
          >
            {t("common.cancel")}
          </Link>
          <Button
            type="submit"
            loading={saving}
            disabled={
              applicantName.trim() === "" ||
              guardianName.trim() === "" ||
              guardianPhone.trim() === "" ||
              targetAcademicYearId === "" ||
              targetClassId === ""
            }
          >
            {t("common.save")}
          </Button>
        </div>
      </form>
    </div>
  );
}
