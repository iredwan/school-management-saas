"use client";

import * as React from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import {
  Activity,
  CalendarCheck,
  CalendarClock,
  CircleDollarSign,
  ReceiptText,
  Users,
} from "lucide-react";
import type { DashboardActivityItem } from "@sms/contracts/dashboard";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { InfiniteFeed } from "@/components/ui/infinite-feed";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useDashboardActivity,
  useDashboardSummary,
} from "@/features/dashboard/api";
import { useMe } from "@/features/auth/api";

const cardClass =
  "rounded-lg border border-border bg-surface p-4 shadow-sm md:p-6";

const dateFormatter = (locale: string) =>
  new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    dateStyle: "medium",
  });

const timeFormatter = (locale: string) =>
  new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });

function SummaryCards() {
  const t = useTranslations();
  const locale = useLocale();
  const summaryQuery = useDashboardSummary();
  const dateFormat = dateFormatter(locale);

  if (summaryQuery.isLoading) {
    return (
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Skeleton variant="card" />
        <Skeleton variant="card" />
        <Skeleton variant="card" />
        <Skeleton variant="card" />
      </div>
    );
  }

  if (summaryQuery.isError || summaryQuery.data === undefined) {
    return (
      <Alert variant="danger">
        <div className="flex flex-col items-start gap-2">
          <p>{t("dashboard.activityError")}</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void summaryQuery.refetch()}
          >
            {t("dashboard.retryCard")}
          </Button>
        </div>
      </Alert>
    );
  }

  const summary = summaryQuery.data;

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      {summary.studentsActive !== null ? (
        <Link href="/app/students" className={`${cardClass} block`}>
          <div className="flex items-center gap-2 text-text-muted">
            <Users aria-hidden="true" className="size-4" />
            <h2 className="text-sm font-medium">
              {t("dashboard.studentsActive")}
            </h2>
          </div>
          <p className="mt-2 text-3xl font-bold tabular-nums text-text">
            {summary.studentsActive}
          </p>
        </Link>
      ) : null}

      {summary.attendanceToday !== null ? (
        <Link href="/app/attendance" className={`${cardClass} block`}>
          <div className="flex items-center gap-2 text-text-muted">
            <CalendarCheck aria-hidden="true" className="size-4" />
            <h2 className="text-sm font-medium">
              {t("dashboard.attendanceTitle")}
            </h2>
          </div>
          {summary.attendanceToday.percentage === null ? (
            <p className="mt-2 text-sm text-text-muted">
              {t("dashboard.attendanceEmpty")}
            </p>
          ) : (
            <>
              <p className="mt-2 text-3xl font-bold tabular-nums text-text">
                {t("dashboard.attendanceRate", {
                  percentage: summary.attendanceToday.percentage,
                })}
              </p>
              <p className="mt-1 text-sm text-text-muted">
                {t("dashboard.attendanceSummary", {
                  present: summary.attendanceToday.present,
                  absent: summary.attendanceToday.absent,
                  late: summary.attendanceToday.late,
                  excused: summary.attendanceToday.excused,
                })}
              </p>
            </>
          )}
        </Link>
      ) : null}

      {summary.finance !== null ? (
        <div className={cardClass}>
          <div className="flex items-center gap-2 text-text-muted">
            <CircleDollarSign aria-hidden="true" className="size-4" />
            <h2 className="text-sm font-medium">
              {t("dashboard.financeTitle")}
            </h2>
          </div>
          <p className="mt-2 text-sm text-text-muted">
            {t("dashboard.outstandingDues")}
          </p>
          <p className="text-3xl font-bold tabular-nums text-text">
            {summary.finance.outstandingTotal}
          </p>
          <p className="mt-2 flex items-center gap-2 text-sm text-text-muted">
            <ReceiptText aria-hidden="true" className="size-4" />
            {t("dashboard.unverifiedPayments")}:{" "}
            <span className="font-semibold tabular-nums text-text">
              {summary.finance.unverifiedPayments}
            </span>
          </p>
        </div>
      ) : null}

      {summary.upcomingExams !== null ? (
        <div className={cardClass}>
          <div className="flex items-center gap-2 text-text-muted">
            <CalendarClock aria-hidden="true" className="size-4" />
            <h2 className="text-sm font-medium">
              {t("dashboard.upcomingExamsTitle")}
            </h2>
          </div>
          {summary.upcomingExams.length === 0 ? (
            <p className="mt-2 text-sm text-text-muted">
              {t("dashboard.upcomingExamsEmpty")}
            </p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {summary.upcomingExams.map((exam) => (
                <li key={exam.id} className="text-sm text-text">
                  <span className="font-medium">{exam.name}</span>{" "}
                  <span className="text-text-muted">
                    · {exam.className} ·{" "}
                    {dateFormat.format(new Date(`${exam.startsOn}T00:00:00Z`))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ActivityFeed() {
  const t = useTranslations();
  const locale = useLocale();
  const activity = useDashboardActivity();
  const formatDate = timeFormatter(locale);

  const items = React.useMemo(
    () => activity.data?.pages.flatMap((page) => page.items) ?? [],
    [activity.data],
  );

  if (activity.isError && items.length === 0) {
    return (
      <section aria-labelledby="recent-activity-heading" className={cardClass}>
        <h2
          id="recent-activity-heading"
          className="mb-3 flex items-center gap-2 text-lg font-semibold text-text"
        >
          <Activity aria-hidden="true" className="size-5" />
          {t("dashboard.activityTitle")}
        </h2>
        <Alert variant="danger">
          <div className="flex flex-col items-start gap-2">
            <p>{t("dashboard.activityError")}</p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void activity.refetch()}
            >
              {t("dashboard.retryCard")}
            </Button>
          </div>
        </Alert>
      </section>
    );
  }

  return (
    <section aria-labelledby="recent-activity-heading" className={cardClass}>
      <h2
        id="recent-activity-heading"
        className="mb-3 flex items-center gap-2 text-lg font-semibold text-text"
      >
        <Activity aria-hidden="true" className="size-5" />
        {t("dashboard.activityTitle")}
      </h2>
      <InfiniteFeed<DashboardActivityItem>
        items={items}
        getKey={(item) => item.id}
        renderItem={(item) => (
          <div className="flex flex-col gap-1 rounded-md border border-border bg-bg p-3">
            <p className="text-sm text-text">
              <span className="font-medium">{item.action}</span>
              {item.actorName !== null ? (
                <span className="text-text-muted"> · {item.actorName}</span>
              ) : null}
            </p>
            <p className="text-xs text-text-subtle">
              {formatDate.format(new Date(item.createdAt))}
            </p>
          </div>
        )}
        hasNextPage={activity.hasNextPage}
        isFetchingNextPage={activity.isFetchingNextPage}
        isLoading={activity.isLoading}
        isFetchNextPageError={activity.isFetchNextPageError}
        onLoadMore={() => void activity.fetchNextPage()}
        onRetry={() => void activity.fetchNextPage()}
        loadingFallback={<Skeleton variant="row" />}
        emptyState={
          <p className="text-sm text-text-muted">
            {t("dashboard.activityEmpty")}
          </p>
        }
        loadMoreLabel={t("dashboard.loadMore")}
        loadingMoreLabel={t("dashboard.loadingMore")}
        retryLabel={t("dashboard.retry")}
        endLabel={t("dashboard.end")}
        nextPageErrorLabel={t("dashboard.nextPageError")}
        showEarlierLabel={t("dashboard.showEarlier")}
        showLatestLabel={t("dashboard.showLatest")}
        hiddenEarlierLabel={(count) => t("dashboard.hiddenEarlier", { count })}
        ariaLabel={t("dashboard.feedLabel")}
      />
    </section>
  );
}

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
      <SummaryCards />
      <ActivityFeed />
    </div>
  );
}
