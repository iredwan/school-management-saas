"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { logoutRequest } from "@/features/auth/api";
import { queryKeys } from "@/lib/query-keys";

export function SignOutAction() {
  const t = useTranslations("common");
  const router = useRouter();
  const queryClient = useQueryClient();
  const [busy, setBusy] = React.useState(false);

  async function signOut(): Promise<void> {
    setBusy(true);
    try {
      await logoutRequest();
    } catch {
      /* the session ends locally even when the request fails */
    }
    queryClient.removeQueries({ queryKey: queryKeys.me });
    router.replace("/login");
  }

  return (
    <Button variant="secondary" loading={busy} onClick={() => void signOut()}>
      {t("signOut")}
    </Button>
  );
}
