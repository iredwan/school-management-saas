"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { PlatformShell } from "@/components/layout/platform-shell";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/features/auth/api";
import { ApiError, apiRequest } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";

function ShellSkeleton() {
  return (
    <div className="flex flex-1 flex-col gap-4 p-6" aria-busy="true">
      <Skeleton variant="text" className="w-1/3" />
      <Skeleton variant="card" />
      <Skeleton variant="row" />
    </div>
  );
}

/**
 * Platform layout (P14-02, AppFlow §5.12): only a `super_admin` may see
 * `/platform/**`. Anyone else — signed-in school staff included — is sent to
 * `/403`; a missing session to `/login` (the API refuses the routes as well).
 */
export default function PlatformLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname() ?? "/platform/schools";
  const queryClient = useQueryClient();
  const t = useTranslations();
  const { data: me, isLoading, error, refetch } = useMe();

  React.useEffect(() => {
    if (error instanceof ApiError) {
      if (error.status === 401) {
        queryClient.removeQueries({ queryKey: queryKeys.me });
        router.replace(`/login?next=${encodeURIComponent(pathname)}`);
        return;
      }
    }
    if (!me) return;
    if (!me.user.emailVerified) {
      router.replace("/verify-email");
      return;
    }
    if (me.user.platformRole !== "super_admin") {
      router.replace("/403");
    }
  }, [error, me, pathname, queryClient, router]);

  if (isLoading) return <ShellSkeleton />;

  if (!me) {
    return (
      <main className="p-8">
        <ErrorState
          title={t("api.unexpected")}
          description={
            error instanceof ApiError && error.message
              ? error.message
              : t("api.offline")
          }
          requestId={error instanceof ApiError ? error.requestId : undefined}
          retryLabel={t("common.retry")}
          onRetry={() => {
            void refetch();
          }}
        />
      </main>
    );
  }

  if (me.user.platformRole !== "super_admin") return <ShellSkeleton />;

  async function signOut(): Promise<void> {
    try {
      await apiRequest("/auth/logout", { method: "POST" });
    } catch {
      /* the session ends locally even when the server call fails */
    }
    queryClient.removeQueries({ queryKey: queryKeys.me });
    router.replace("/login");
  }

  return (
    <PlatformShell me={me} pathname={pathname} onSignOut={signOut}>
      {children}
    </PlatformShell>
  );
}
