"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import {
  StudentForm,
  emptyStudentForm,
} from "@/features/students/student-form";

export default function NewStudentPage() {
  const t = useTranslations();
  const router = useRouter();
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">{t("students.new")}</h1>
          <p className="mt-1 text-text-muted">{t("students.newDescription")}</p>
        </div>
        <Link
          href="/app/students"
          className={buttonVariants({ variant: "secondary" })}
        >
          {t("students.backToList")}
        </Link>
      </div>
      <StudentForm
        mode="create"
        initial={emptyStudentForm()}
        onSaved={(student) => {
          router.push(`/app/students/${student.id}`);
        }}
      />
    </div>
  );
}
