"use client";

import { useTranslations } from "next-intl";
import { StatusPage } from "@/components/layout/status-page";
import { SignOutAction } from "@/components/layout/sign-out-button";

export default function SuspendedPage() {
  const t = useTranslations("pages.suspended");
  return (
    <StatusPage
      code=""
      title={t("title")}
      description={t("description")}
      action={<SignOutAction />}
    />
  );
}
