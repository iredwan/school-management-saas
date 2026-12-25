"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { AppShell } from "@/components/layout/app-shell";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/features/auth/api";
import { ApiError, apiRequest } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";

function ShellSkeleton() {
  return (
    <div className="flex min-h-screen">
      <div className="hidden w-[264px] flex-col gap-2 border-r border-border bg-surface p-4 lg:flex">
        <Skeleton variant="row" />
        <Skeleton variant="row" />
        <Skeleton variant="row" />
      </div>
      <div className="flex flex-1 flex-col gap-4 p-6">
        <Skeleton variant="text" className="w-1/3" />
        <Skeleton variant="card" />
        <Skeleton variant="row" />
      </div>
    </div>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() ?? "/app/dashboard";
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
      if (error.code === "EMAIL_NOT_VERIFIED") {
        router.replace("/verify-email");
        return;
      }
    }
    if (!me) return;
    if (!me.user.emailVerified) router.replace("/verify-email");
    // Support mode (P14-01): a Super Admin viewing one school has no
    // membership — the support context itself is the school context.
    else if (me.memberships.length === 0 && me.support === null) {
      // A Super Admin without support mode has no school workspace at all —
      // it belongs in the platform console, not on the "no school" page.
      router.replace(
        me.user.platformRole === "super_admin"
          ? "/platform/schools"
          : "/no-school",
      );
    } else if (!me.activeSchoolId) router.replace("/select-school");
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

  async function signOut(): Promise<void> {
    try {
      await apiRequest("/auth/logout", { method: "POST" });
    } catch {
      /* the session ends locally even when the server call fails */
    }
    queryClient.removeQueries({ queryKey: queryKeys.me });
    router.replace("/login");
  }

  async function exitSupport(): Promise<void> {
    try {
      await apiRequest("/platform/support", { method: "DELETE" });
    } catch {
      /* leaving the page ends the support view locally even on failure */
    }
    await queryClient.invalidateQueries({ queryKey: queryKeys.me });
    router.replace("/platform/schools");
  }

  async function switchSchool(schoolId: string): Promise<void> {
    await apiRequest("/auth/active-school", {
      method: "POST",
      body: { schoolId },
    });
    await queryClient.invalidateQueries({ queryKey: queryKeys.me });
  }

  return (
    <AppShell
      me={me}
      onSignOut={signOut}
      onSwitchSchool={switchSchool}
      onExitSupport={exitSupport}
      onExtendSession={() => {
        void refetch();
      }}
    >
      {children}
    </AppShell>
  );
}
