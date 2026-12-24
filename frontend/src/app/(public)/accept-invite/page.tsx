"use client";

import * as React from "react";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AuthCard, AuthLink } from "@/components/layout/auth-card";
import { useMe } from "@/features/auth/api";
import { acceptInvitation, previewInvitation } from "@/features/users/api";
import { ApiError } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";

export default function AcceptInvitePage() {
  return (
    <Suspense fallback={null}>
      <AcceptInviteView />
    </Suspense>
  );
}

function AcceptInviteView() {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const [token] = React.useState(() => searchParams.get("token") ?? "");
  const [accepting, setAccepting] = React.useState(false);
  const [acceptError, setAcceptError] = React.useState<string | null>(null);

  const previewQuery = useQuery({
    queryKey: ["invitation-preview", token],
    queryFn: () => previewInvitation(token),
    enabled: token.length > 0,
    retry: false,
    staleTime: 60_000,
  });
  const meQuery = useMe();
  const me = meQuery.data;
  const returnPath = `/accept-invite?token=${encodeURIComponent(token)}`;

  if (token.length === 0) {
    return (
      <AuthCard
        title={t("pages.acceptInvite.invalid.title")}
        subtitle={t("pages.acceptInvite.invalid.description")}
      >
        <AuthLink href="/login">
          {t("pages.acceptInvite.invalid.signIn")}
        </AuthLink>
      </AuthCard>
    );
  }

  if (previewQuery.isLoading) {
    return (
      <AuthCard
        title={t("pages.acceptInvite.title")}
        subtitle={t("pages.acceptInvite.loading")}
      >
        <Skeleton variant="row" />
        <Skeleton variant="row" />
      </AuthCard>
    );
  }

  if (previewQuery.isError || !previewQuery.data) {
    return (
      <AuthCard
        title={t("pages.acceptInvite.invalid.title")}
        subtitle={t("pages.acceptInvite.invalid.description")}
      >
        <AuthLink href="/login">
          {t("pages.acceptInvite.invalid.signIn")}
        </AuthLink>
      </AuthCard>
    );
  }

  const preview = previewQuery.data;
  const signedIn = me !== undefined;
  const emailMatches =
    signedIn && me.user.email.toLowerCase() === preview.email.toLowerCase();

  async function accept(): Promise<void> {
    setAcceptError(null);
    setAccepting(true);
    try {
      await acceptInvitation({ token });
      await queryClient.invalidateQueries({ queryKey: queryKeys.me });
      toast.success(t("pages.acceptInvite.accepted"));
      router.replace("/app/dashboard");
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 403) {
          setAcceptError(t("pages.acceptInvite.mismatch"));
        } else if (error.status === 409) {
          setAcceptError(t("pages.acceptInvite.alreadyMember"));
        } else {
          setAcceptError(t("pages.acceptInvite.invalid.description"));
        }
      } else {
        setAcceptError(t("api.unexpected"));
      }
      void previewQuery.refetch();
    } finally {
      setAccepting(false);
    }
  }

  return (
    <AuthCard
      title={t("pages.acceptInvite.title")}
      subtitle={t("pages.acceptInvite.description", {
        school: preview.schoolName,
        role: t(`roles.${preview.role}`),
      })}
    >
      <p className="text-sm text-text-muted">
        {t("pages.acceptInvite.emailNote", { email: preview.email })}
      </p>

      {acceptError ? <Alert variant="danger">{acceptError}</Alert> : null}

      {!signedIn ? (
        <>
          <p className="text-sm text-text-muted">
            {t("pages.acceptInvite.signInPrompt")}
          </p>
          <div className="flex flex-wrap gap-3">
            <AuthLink href={`/login?next=${encodeURIComponent(returnPath)}`}>
              {t("pages.acceptInvite.signIn")}
            </AuthLink>
            <AuthLink href="/register">
              {t("pages.acceptInvite.register")}
            </AuthLink>
          </div>
        </>
      ) : null}

      {signedIn && !emailMatches ? (
        <Alert variant="warning">
          {t("pages.acceptInvite.mismatch")}{" "}
          <AuthLink href={`/login?next=${encodeURIComponent(returnPath)}`}>
            {t("pages.acceptInvite.signIn")}
          </AuthLink>
        </Alert>
      ) : null}

      {emailMatches ? (
        <Button
          onClick={() => void accept()}
          loading={accepting}
          disabled={accepting}
        >
          {t("pages.acceptInvite.accept")}
        </Button>
      ) : null}
    </AuthCard>
  );
}
