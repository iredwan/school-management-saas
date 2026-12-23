"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { OAUTH_ERROR_CODES } from "@sms/contracts/auth";
import { Alert } from "@/components/ui/alert";
import { AuthCard, AuthLink } from "@/components/layout/auth-card";

export default function AuthErrorPage() {
  return (
    <Suspense fallback={null}>
      <AuthErrorContent />
    </Suspense>
  );
}

function AuthErrorContent() {
  const t = useTranslations("auth.error");
  const tCommon = useTranslations("common");
  const searchParams = useSearchParams();
  const rawCode = searchParams.get("code") ?? "";
  const code = (OAUTH_ERROR_CODES as readonly string[]).includes(rawCode)
    ? rawCode
    : "unknown";

  return (
    <AuthCard
      title={t("title")}
      footer={<AuthLink href="/login">{tCommon("backToSignIn")}</AuthLink>}
    >
      <Alert variant="danger">{t(code as Parameters<typeof t>[0])}</Alert>
    </AuthCard>
  );
}
