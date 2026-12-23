"use client";

import { useTranslations } from "next-intl";
import { LayoutDashboard } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { useMe } from "@/features/auth/api";

export default function DashboardPage() {
  const t = useTranslations();
  const { data: me } = useMe();

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-text">{t("dashboard.title")}</h1>
        {me ? (
          <p className="mt-1 text-text-muted">
            {t("dashboard.greeting", { name: me.user.name })}
          </p>
        ) : null}
      </div>
      <EmptyState
        icon={<LayoutDashboard className="size-8" />}
        title={t("dashboard.emptyTitle")}
        description={t("dashboard.emptyDescription")}
      />
    </div>
  );
}
