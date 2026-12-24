"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Items rendered into the DOM at once; older/newer items stay in memory. */
export const INFINITE_FEED_WINDOW = 200;

export interface InfiniteFeedProps<T> {
  /** Accumulated items from `useInfiniteQuery` (any order, duplicates allowed). */
  items: readonly T[];
  getKey: (item: T) => string;
  renderItem: (item: T, index: number) => React.ReactNode;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  /** First-load state (skeleton), distinct from "next page" loading. */
  isLoading?: boolean;
  /** Next-page failure: previously loaded items stay visible with Retry. */
  isFetchNextPageError?: boolean;
  onLoadMore: () => void;
  onRetry?: () => void;
  /** Resets the cursor/window state when filters/search change (AppFlow §7.3). */
  resetKey?: string;
  loadingFallback?: React.ReactNode;
  emptyState?: React.ReactNode;
  loadMoreLabel: string;
  loadingMoreLabel: string;
  retryLabel: string;
  endLabel: string;
  nextPageErrorLabel: string;
  showEarlierLabel: string;
  showLatestLabel: string;
  hiddenEarlierLabel: (count: number) => string;
  ariaLabel?: string;
  windowSize?: number;
  className?: string;
}

type RequestGuard = { pending: boolean };

/**
 * Reusable infinite feed (P12-05, AppFlow §7.3, Business Spec §7.4):
 * IntersectionObserver auto-load with an always-present "Load more" fallback,
 * end/error/retry states (retry keeps the loaded items), de-duplication by
 * stable id, filter reset and DOM windowing beyond 200 items.
 */
export function InfiniteFeed<T>({
  items,
  getKey,
  renderItem,
  hasNextPage,
  isFetchingNextPage,
  isLoading = false,
  isFetchNextPageError = false,
  onLoadMore,
  onRetry,
  resetKey = "",
  loadingFallback,
  emptyState,
  loadMoreLabel,
  loadingMoreLabel,
  retryLabel,
  endLabel,
  nextPageErrorLabel,
  showEarlierLabel,
  showLatestLabel,
  hiddenEarlierLabel,
  ariaLabel,
  windowSize = INFINITE_FEED_WINDOW,
  className,
}: InfiniteFeedProps<T>) {
  // De-duplicate by stable id (AppFlow §7.3: "Duplicate items are de-duplicated by id").
  const uniqueItems = React.useMemo(() => {
    const seen = new Set<string>();
    const result: Array<{ key: string; item: T }> = [];
    for (const item of items) {
      const key = getKey(item);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({ key, item });
    }
    return result;
  }, [items, getKey]);

  // The window and the request guard are keyed by resetKey, so a filter change
  // starts a fresh cursor/window without a setState-in-effect cascade.
  const [windowState, setWindowState] = React.useState<{
    key: string;
    start: number | null;
  }>({ key: resetKey, start: null });
  const windowStart = windowState.key === resetKey ? windowState.start : null;
  const setWindowStart = React.useCallback(
    (start: number | null) => setWindowState({ key: resetKey, start }),
    [resetKey],
  );
  const guardRef = React.useRef<RequestGuard & { key: string }>({
    pending: false,
    key: resetKey,
  });
  const sentinelRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!isFetchingNextPage) guardRef.current.pending = false;
  }, [isFetchingNextPage]);

  const canAutoLoad =
    hasNextPage && !isFetchingNextPage && !isFetchNextPageError;

  const requestNext = React.useCallback(() => {
    if (!canAutoLoad) return;
    if (guardRef.current.key !== resetKey) {
      guardRef.current = { pending: false, key: resetKey };
    }
    // Rapid scroll never issues two requests for the same cursor.
    if (guardRef.current.pending) return;
    guardRef.current.pending = true;
    onLoadMore();
  }, [canAutoLoad, onLoadMore, resetKey]);

  const requestRef = React.useRef(requestNext);
  React.useEffect(() => {
    requestRef.current = requestNext;
  }, [requestNext]);

  React.useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const node = sentinelRef.current;
    if (node === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          requestRef.current();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  if (isLoading && uniqueItems.length === 0) {
    return <div className={className}>{loadingFallback}</div>;
  }
  if (uniqueItems.length === 0) {
    if (isFetchNextPageError) {
      return (
        <div className={cn("flex flex-col items-start gap-3", className)}>
          <p role="alert" className="text-sm text-danger">
            {nextPageErrorLabel}
          </p>
          <Button variant="secondary" onClick={onRetry ?? onLoadMore}>
            {retryLabel}
          </Button>
        </div>
      );
    }
    return <div className={className}>{emptyState}</div>;
  }

  const total = uniqueItems.length;
  const latestStart = Math.max(0, total - windowSize);
  const effectiveStart =
    windowStart === null
      ? latestStart
      : Math.min(Math.max(0, windowStart), latestStart);
  const visible = uniqueItems.slice(
    effectiveStart,
    effectiveStart + windowSize,
  );
  const hiddenBefore = effectiveStart;
  const hiddenAfter = total - (effectiveStart + visible.length);
  const isEarlierView = effectiveStart < latestStart;

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      {hiddenBefore > 0 ? (
        <div className="flex items-center gap-2">
          <span className="text-sm text-text-muted">
            {hiddenEarlierLabel(hiddenBefore)}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              setWindowStart(Math.max(0, effectiveStart - windowSize))
            }
          >
            {showEarlierLabel}
          </Button>
        </div>
      ) : null}
      {isEarlierView ? (
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setWindowStart(null)}
          >
            {showLatestLabel}
          </Button>
        </div>
      ) : null}

      <div
        role="feed"
        aria-label={ariaLabel}
        aria-busy={isFetchingNextPage}
        className="flex flex-col gap-3"
      >
        {visible.map(({ key, item }, index) => (
          <div
            key={key}
            role="article"
            data-feed-item={key}
            aria-posinset={effectiveStart + index + 1}
            aria-setsize={total}
          >
            {renderItem(item, effectiveStart + index)}
          </div>
        ))}
      </div>

      {isFetchNextPageError ? (
        <div
          className="flex flex-col items-start gap-2 rounded-md border border-danger bg-danger-subtle p-3"
          role="alert"
        >
          <p className="text-sm text-danger">{nextPageErrorLabel}</p>
          <Button variant="secondary" size="sm" onClick={onRetry ?? onLoadMore}>
            {retryLabel}
          </Button>
        </div>
      ) : null}

      <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />

      {hasNextPage && !isFetchNextPageError ? (
        <div className="flex justify-center">
          <Button
            variant="secondary"
            loading={isFetchingNextPage}
            disabled={isFetchingNextPage}
            onClick={requestNext}
          >
            {isFetchingNextPage ? loadingMoreLabel : loadMoreLabel}
          </Button>
        </div>
      ) : null}

      {!hasNextPage && hiddenAfter >= 0 ? (
        <p className="text-center text-sm text-text-muted" role="status">
          {endLabel}
        </p>
      ) : null}
    </div>
  );
}
