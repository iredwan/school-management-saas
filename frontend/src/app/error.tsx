"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { StatusPage } from "@/components/layout/status-page";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations();

  return (
    <StatusPage
      code="500"
      title={t("pages.serverError.title")}
      description={t("pages.serverError.description")}
      action={
        <Button variant="secondary" onClick={reset}>
          {t("common.retry")}
        </Button>
      }
      homeHref="/app/dashboard"
      homeLabel={t("pages.serverError.home")}
    />
  );
}
