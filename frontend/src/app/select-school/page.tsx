"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { AuthCard } from "@/components/layout/auth-card";
import { useMe } from "@/features/auth/api";
import { ApiError, apiRequest } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";

export default function SelectSchoolPage() {
  const t = useTranslations();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: me, isLoading, error } = useMe();
  const [submittingId, setSubmittingId] = React.useState<string | null>(null);
  const [formError, setFormError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (error instanceof ApiError && error.status === 401) {
      router.replace("/login");
    }
  }, [error, router]);

  async function choose(schoolId: string): Promise<void> {
    setFormError(null);
    setSubmittingId(schoolId);
    try {
      await apiRequest("/auth/active-school", {
        method: "POST",
        body: { schoolId },
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.me });
      router.replace("/app/dashboard");
    } catch (caught) {
      setFormError(
        caught instanceof ApiError
          ? caught.message
          : t("pages.selectSchool.error"),
      );
    } finally {
      setSubmittingId(null);
    }
  }

  return (
    <AuthCard
      title={t("pages.selectSchool.title")}
      subtitle={t("pages.selectSchool.description")}
    >
      {formError ? <Alert variant="danger">{formError}</Alert> : null}
      {isLoading ? (
        <div className="flex flex-col gap-2">
          <Skeleton variant="row" />
          <Skeleton variant="row" />
        </div>
      ) : null}
      {me ? (
        <ul className="flex flex-col gap-2">
          {me.memberships.map((membership) => {
            const suspended = membership.status !== "active";
            return (
              <li key={membership.schoolId}>
                <button
                  type="button"
                  disabled={suspended || submittingId !== null}
                  onClick={() => void choose(membership.schoolId)}
                  className="flex w-full items-center justify-between gap-3 rounded-md border border-border-strong bg-bg p-3 text-left text-text hover:bg-surface-2 disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-text-muted"
                >
                  <span className="flex flex-col">
                    <span className="font-medium">{membership.schoolName}</span>
                    <span className="text-sm text-text-muted">
                      {t(`roles.${membership.role}`)}
                    </span>
                  </span>
                  {suspended ? (
                    <StatusBadge variant="warning">
                      {t("pages.selectSchool.suspendedSchool")}
                    </StatusBadge>
                  ) : (
                    <span className="text-sm font-medium text-primary">
                      {t("pages.selectSchool.continue")}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {error && !isLoading ? (
        <Button variant="secondary" onClick={() => router.replace("/login")}>
          {t("common.backToSignIn")}
        </Button>
      ) : null}
    </AuthCard>
  );
}
