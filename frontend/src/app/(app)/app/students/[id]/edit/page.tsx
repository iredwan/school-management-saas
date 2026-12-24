"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useStudent } from "@/features/students/api";
import { StudentForm, studentToForm } from "@/features/students/student-form";
import { ApiError } from "@/lib/api/client";

export default function EditStudentPage() {
  const t = useTranslations();
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const studentId = params.id;
  const query = useStudent(studentId);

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
        title={t("students.edit")}
        description={t("students.error")}
        requestId={
          query.error instanceof ApiError ? query.error.requestId : undefined
        }
        retryLabel={t("common.retry")}
        onRetry={() => void query.refetch()}
      />
    );
  }
  const student = query.data;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {t("students.editTitle", { name: student.fullName })}
          </h1>
          <p className="mt-1 text-text-muted">{student.studentCode}</p>
        </div>
        <Link
          href={`/app/students/${student.id}`}
          className={buttonVariants({ variant: "secondary" })}
        >
          {t("students.backToDetail")}
        </Link>
      </div>
      <StudentForm
        key={student.version}
        mode="edit"
        studentId={student.id}
        version={student.version}
        initial={studentToForm(student)}
        onSaved={() => {
          router.push(`/app/students/${student.id}`);
        }}
      />
    </div>
  );
}
