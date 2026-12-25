"use client";

import * as React from "react";
import { useLocale, useTranslations } from "next-intl";
import { ScrollText } from "lucide-react";
import type { PlatformAuditLogItem } from "@sms/contracts/platform";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { InfiniteFeed } from "@/components/ui/infinite-feed";
import { Skeleton } from "@/components/ui/skeleton";
import { TextField } from "@/components/ui/text-field";
import {
  usePlatformAuditLogs,
  type PlatformAuditFilters,
} from "@/features/platform/api";

interface FilterDraft {
  schoolId: string;
  actorUserId: string;
  action: string;
  targetType: string;
  from: string;
  to: string;
}

const EMPTY_DRAFT: FilterDraft = {
  schoolId: "",
  actorUserId: "",
  action: "",
  targetType: "",
  from: "",
  to: "",
};

function toFilters(draft: FilterDraft): PlatformAuditFilters {
  return {
    ...(draft.schoolId.trim() === ""
      ? {}
      : { schoolId: draft.schoolId.trim() }),
    ...(draft.actorUserId.trim() === ""
      ? {}
      : { actorUserId: draft.actorUserId.trim() }),
    ...(draft.action.trim() === "" ? {} : { action: draft.action.trim() }),
    ...(draft.targetType.trim() === ""
      ? {}
      : { targetType: draft.targetType.trim() }),
    ...(draft.from === "" ? {} : { from: `${draft.from}T00:00:00.000Z` }),
    ...(draft.to === "" ? {} : { to: `${draft.to}T23:59:59.999Z` }),
  };
}

/**
 * Platform cross-tenant audit feed (P14-02, AppFlow §5.12): every school's
 * sensitive actions in one cursor feed, each item carrying the owning school.
 */
export default function PlatformAuditLogsPage() {
  const t = useTranslations();
  const locale = useLocale();
  const [draft, setDraft] = React.useState<FilterDraft>(EMPTY_DRAFT);
  const [applied, setApplied] = React.useState<FilterDraft>(EMPTY_DRAFT);

  const filters = React.useMemo(() => toFilters(applied), [applied]);
  const logs = usePlatformAuditLogs(filters);

  const items = React.useMemo(
    () => logs.data?.pages.flatMap((page) => page.items) ?? [],
    [logs.data],
  );

  const format = new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  function update(field: keyof FilterDraft, value: string): void {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-text">
          {t("platform.auditLogs.title")}
        </h1>
        <p className="mt-1 text-text-muted">
          {t("platform.auditLogs.subtitle")}
        </p>
      </div>

      <form
        className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
        onSubmit={(event) => {
          event.preventDefault();
          setApplied(draft);
        }}
      >
        <p className="text-sm text-text-muted">
          {t("platform.auditLogs.filterHint")}
        </p>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <TextField
            id="platform-audit-school"
            label={t("platform.auditLogs.schoolId")}
            value={draft.schoolId}
            onChange={(event) => update("schoolId", event.target.value)}
          />
          <TextField
            id="platform-audit-action"
            label={t("platform.auditLogs.action")}
            value={draft.action}
            onChange={(event) => update("action", event.target.value)}
          />
          <TextField
            id="platform-audit-target-type"
            label={t("platform.auditLogs.targetType")}
            value={draft.targetType}
            onChange={(event) => update("targetType", event.target.value)}
          />
          <TextField
            id="platform-audit-actor"
            label={t("platform.auditLogs.actorUserId")}
            value={draft.actorUserId}
            onChange={(event) => update("actorUserId", event.target.value)}
          />
          <TextField
            id="platform-audit-from"
            type="date"
            label={t("platform.auditLogs.from")}
            value={draft.from}
            onChange={(event) => update("from", event.target.value)}
          />
          <TextField
            id="platform-audit-to"
            type="date"
            label={t("platform.auditLogs.to")}
            value={draft.to}
            onChange={(event) => update("to", event.target.value)}
          />
        </div>
        <div className="flex flex-wrap justify-end gap-3">
          <Button
            variant="secondary"
            onClick={() => {
              setDraft(EMPTY_DRAFT);
              setApplied(EMPTY_DRAFT);
            }}
          >
            {t("platform.auditLogs.clear")}
          </Button>
          <Button type="submit">{t("platform.auditLogs.apply")}</Button>
        </div>
      </form>

      {logs.isError && items.length === 0 ? (
        <Alert variant="danger">
          <div className="flex flex-col items-start gap-2">
            <p>{t("api.unexpected")}</p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void logs.refetch()}
            >
              {t("platform.auditLogs.retry")}
            </Button>
          </div>
        </Alert>
      ) : (
        <InfiniteFeed<PlatformAuditLogItem>
          items={items}
          getKey={(item) => item.id}
          resetKey={JSON.stringify(filters)}
          renderItem={(item) => (
            <article className="rounded-lg border border-border bg-surface p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-sm font-semibold text-text">
                  {item.action}
                </h2>
                <time
                  dateTime={item.createdAt}
                  className="text-xs text-text-subtle"
                >
                  {format.format(new Date(item.createdAt))}
                </time>
              </div>
              <p className="mt-1 text-xs text-text-muted">
                {t("platform.auditLogs.byActor", {
                  name: item.actorName ?? t("platform.auditLogs.unknownActor"),
                })}
                {item.actorRole !== null ? ` · ${item.actorRole}` : ""}
                {item.schoolName !== null
                  ? ` · ${item.schoolName}`
                  : ` · ${t("platform.auditLogs.platformEvent")}`}
                {item.targetType !== null
                  ? ` · ${item.targetType}${item.targetId !== null ? `: ${item.targetId}` : ""}`
                  : ""}
              </p>
            </article>
          )}
          hasNextPage={logs.hasNextPage}
          isFetchingNextPage={logs.isFetchingNextPage}
          isLoading={logs.isLoading}
          isFetchNextPageError={logs.isFetchNextPageError}
          onLoadMore={() => void logs.fetchNextPage()}
          onRetry={() => void logs.fetchNextPage()}
          loadingFallback={
            <div className="flex flex-col gap-3">
              <Skeleton variant="row" />
              <Skeleton variant="row" />
              <Skeleton variant="row" />
            </div>
          }
          emptyState={
            <EmptyState
              icon={<ScrollText className="size-8" />}
              title={t("platform.auditLogs.emptyTitle")}
              description={t("platform.auditLogs.emptyDescription")}
            />
          }
          loadMoreLabel={t("platform.auditLogs.loadMore")}
          loadingMoreLabel={t("platform.auditLogs.loadingMore")}
          retryLabel={t("platform.auditLogs.retry")}
          endLabel={t("platform.auditLogs.end")}
          nextPageErrorLabel={t("platform.auditLogs.nextPageError")}
          showEarlierLabel={t("platform.auditLogs.showEarlier")}
          showLatestLabel={t("platform.auditLogs.showLatest")}
          hiddenEarlierLabel={(count) =>
            t("platform.auditLogs.hiddenEarlier", { count })
          }
          ariaLabel={t("platform.auditLogs.feedLabel")}
        />
      )}
    </div>
  );
}
