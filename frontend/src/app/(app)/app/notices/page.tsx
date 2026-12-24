"use client";

import * as React from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Bell, Plus } from "lucide-react";
import { toast } from "sonner";
import type { Notice } from "@sms/contracts/notices";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { InfiniteFeed } from "@/components/ui/infinite-feed";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMe } from "@/features/auth/api";
import {
  useDeleteNotice,
  useMarkNoticeRead,
  useNoticeFeed,
  useNoticeInvalidation,
  useNotices,
  publishNotice,
  archiveNotice,
} from "@/features/notices/api";

const dateFormatter = (locale: string) =>
  new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });

const STATUS_VARIANT = {
  draft: "neutral",
  scheduled: "warning",
  published: "success",
  archived: "info",
} as const;

function audienceSummary(
  notice: Notice,
  t: ReturnType<typeof useTranslations>,
): string {
  if (notice.audienceType === "all") return t("notices.audienceAll");
  if (notice.audienceType === "roles") {
    return notice.audience.roles
      .map((entry) => t(`notices.roleNames.${entry.role}`))
      .join(", ");
  }
  return notice.audience.classes.map((entry) => entry.className).join(", ");
}

function FeedView() {
  const t = useTranslations();
  const locale = useLocale();
  const feed = useNoticeFeed();
  const markRead = useMarkNoticeRead();
  const format = dateFormatter(locale);

  const items = React.useMemo(
    () => feed.data?.pages.flatMap((page) => page.items) ?? [],
    [feed.data],
  );

  if (feed.isError && items.length === 0) {
    return (
      <Alert variant="danger">
        <div className="flex flex-col items-start gap-2">
          <p>{t("notices.nextPageError")}</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void feed.refetch()}
          >
            {t("notices.retry")}
          </Button>
        </div>
      </Alert>
    );
  }

  function onMarkRead(id: string): void {
    markRead.mutate(id, {
      onSuccess: () => toast.success(t("notices.markedRead")),
      onError: () => toast.error(t("notices.actionFailed")),
    });
  }

  return (
    <InfiniteFeed<Notice>
      items={items}
      getKey={(item) => item.id}
      resetKey=""
      renderItem={(notice) => (
        <article className="rounded-lg border border-border bg-surface p-4 shadow-sm md:p-6">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold text-text">
                {notice.title}
              </h2>
              {notice.readAt === null ? (
                <StatusBadge variant="warning">
                  {t("notices.unread")}
                </StatusBadge>
              ) : null}
            </div>
            {notice.readAt === null ? (
              <Button
                variant="secondary"
                size="sm"
                loading={markRead.isPending && markRead.variables === notice.id}
                onClick={() => onMarkRead(notice.id)}
              >
                {t("notices.markRead")}
              </Button>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-text-subtle">
            {audienceSummary(notice, t)}
            {notice.publishedAt !== null
              ? ` · ${format.format(new Date(notice.publishedAt))}`
              : ""}
            {notice.createdByName !== "" ? ` · ${notice.createdByName}` : ""}
          </p>
          <p className="mt-3 whitespace-pre-wrap text-sm text-text">
            {notice.body}
          </p>
          {notice.attachments.length > 0 ? (
            <div className="mt-3">
              <h3 className="text-xs font-medium text-text-muted">
                {t("notices.attachments")}
              </h3>
              <ul className="mt-1 flex flex-col gap-1 text-sm text-text">
                {notice.attachments.map((file) => (
                  <li key={file.id}>{file.originalName ?? file.mimeType}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </article>
      )}
      hasNextPage={feed.hasNextPage}
      isFetchingNextPage={feed.isFetchingNextPage}
      isLoading={feed.isLoading}
      isFetchNextPageError={feed.isFetchNextPageError}
      onLoadMore={() => void feed.fetchNextPage()}
      onRetry={() => void feed.fetchNextPage()}
      loadingFallback={
        <div className="flex flex-col gap-3">
          <Skeleton variant="card" />
          <Skeleton variant="card" />
        </div>
      }
      emptyState={
        <EmptyState
          icon={<Bell className="size-8" />}
          title={t("notices.feedEmptyTitle")}
          description={t("notices.feedEmptyDescription")}
        />
      }
      loadMoreLabel={t("notices.loadMore")}
      loadingMoreLabel={t("notices.loadingMore")}
      retryLabel={t("notices.retry")}
      endLabel={t("notices.end")}
      nextPageErrorLabel={t("notices.nextPageError")}
      showEarlierLabel={t("notices.showEarlier")}
      showLatestLabel={t("notices.showLatest")}
      hiddenEarlierLabel={(count) => t("notices.hiddenEarlier", { count })}
      ariaLabel={t("notices.feedLabel")}
    />
  );
}

function ManageView() {
  const t = useTranslations();
  const locale = useLocale();
  const invalidate = useNoticeInvalidation();
  const deleteMutation = useDeleteNotice();
  const noticesQuery = useNotices({
    page: 1,
    pageSize: 50,
    sortBy: "createdAt",
    sortOrder: "desc",
  });
  const format = dateFormatter(locale);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [confirm, setConfirm] = React.useState<{
    kind: "delete" | "archive";
    notice: Notice;
  } | null>(null);

  async function onPublish(notice: Notice): Promise<void> {
    setBusyId(notice.id);
    try {
      await publishNotice(notice.id, {});
      toast.success(t("notices.publishedToast"));
      invalidate();
    } catch {
      toast.error(t("notices.actionFailed"));
    } finally {
      setBusyId(null);
    }
  }

  async function onConfirm(): Promise<void> {
    if (confirm === null) return;
    const { kind, notice } = confirm;
    setBusyId(notice.id);
    try {
      if (kind === "delete") {
        await deleteMutation.mutateAsync(notice.id);
        toast.success(t("notices.deletedToast"));
      } else {
        await archiveNotice(notice.id);
        toast.success(t("notices.archivedToast"));
      }
      setConfirm(null);
    } catch {
      toast.error(t("notices.actionFailed"));
    } finally {
      setBusyId(null);
    }
  }

  if (noticesQuery.isLoading) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton variant="row" />
        <Skeleton variant="row" />
        <Skeleton variant="row" />
      </div>
    );
  }
  if (noticesQuery.isError || noticesQuery.data === undefined) {
    return (
      <Alert variant="danger">
        <div className="flex flex-col items-start gap-2">
          <p>{t("notices.actionFailed")}</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void noticesQuery.refetch()}
          >
            {t("notices.retry")}
          </Button>
        </div>
      </Alert>
    );
  }
  const rows = noticesQuery.data.items;
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={<Bell className="size-8" />}
        title={t("notices.manageEmpty")}
        description={t("notices.feedEmptyDescription")}
      />
    );
  }

  return (
    <>
      <ul className="flex flex-col gap-3">
        {rows.map((notice) => (
          <li
            key={notice.id}
            className="rounded-lg border border-border bg-surface p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-text">
                    {notice.title}
                  </h2>
                  <StatusBadge variant={STATUS_VARIANT[notice.status]}>
                    {t(
                      `notices.status${notice.status.charAt(0).toUpperCase()}${notice.status.slice(1)}`,
                    )}
                  </StatusBadge>
                </div>
                <p className="mt-1 text-xs text-text-subtle">
                  {audienceSummary(notice, t)} ·{" "}
                  {format.format(new Date(notice.createdAt))}
                  {notice.publishAt !== null
                    ? ` · ${t("notices.statusScheduled")}: ${format.format(new Date(notice.publishAt))}`
                    : ""}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {notice.status === "draft" || notice.status === "scheduled" ? (
                  <Button
                    size="sm"
                    loading={busyId === notice.id}
                    onClick={() => void onPublish(notice)}
                  >
                    {t("notices.publishNow")}
                  </Button>
                ) : null}
                {notice.status !== "archived" ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busyId === notice.id}
                    onClick={() => setConfirm({ kind: "archive", notice })}
                  >
                    {t("notices.archive")}
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busyId === notice.id}
                  onClick={() => setConfirm({ kind: "delete", notice })}
                >
                  {t("notices.delete")}
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={
          confirm?.kind === "delete"
            ? t("notices.deleteConfirmTitle")
            : t("notices.archiveConfirmTitle")
        }
        description={
          confirm?.kind === "delete"
            ? t("notices.deleteConfirmBody")
            : t("notices.archiveConfirmBody")
        }
        confirmLabel={
          confirm?.kind === "delete"
            ? t("notices.deleteConfirm")
            : t("notices.archiveConfirm")
        }
        cancelLabel={t("notices.cancel")}
        destructive={confirm?.kind === "delete"}
        loading={busyId !== null}
        onConfirm={() => void onConfirm()}
        closeLabel={t("common.close")}
      />
    </>
  );
}

export default function NoticesPage() {
  const t = useTranslations();
  const me = useMe();
  const canPublish = me.data?.permissions.includes("notices.publish") === true;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-text">{t("notices.title")}</h1>
          <p className="mt-1 text-text-muted">{t("notices.subtitle")}</p>
        </div>
        {canPublish ? (
          <Link
            href="/app/notices/new"
            className={buttonVariants({ variant: "primary" })}
          >
            <Plus aria-hidden="true" className="size-4" />
            {t("notices.newNotice")}
          </Link>
        ) : null}
      </div>

      {canPublish ? (
        <Tabs defaultValue="feed">
          <TabsList>
            <TabsTrigger value="feed">{t("notices.tabFeed")}</TabsTrigger>
            <TabsTrigger value="manage">{t("notices.tabManage")}</TabsTrigger>
          </TabsList>
          <TabsContent value="feed">
            <FeedView />
          </TabsContent>
          <TabsContent value="manage">
            <ManageView />
          </TabsContent>
        </Tabs>
      ) : (
        <FeedView />
      )}
    </div>
  );
}
