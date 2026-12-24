import * as React from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InfiniteFeed } from "@/components/ui/infinite-feed";

interface Item {
  id: string;
  label: string;
}

type IOCallback = (entries: Array<{ isIntersecting: boolean }>) => void;

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  readonly observe = vi.fn();
  readonly unobserve = vi.fn();
  readonly disconnect = vi.fn();
  private readonly callback: IOCallback;

  constructor(callback: IOCallback) {
    this.callback = callback;
    FakeIntersectionObserver.instances.push(this);
  }

  trigger(isIntersecting = true): void {
    this.callback([{ isIntersecting }]);
  }
}

const originalIO = globalThis.IntersectionObserver;

beforeEach(() => {
  FakeIntersectionObserver.instances = [];
  globalThis.IntersectionObserver =
    FakeIntersectionObserver as unknown as typeof IntersectionObserver;
});

afterEach(() => {
  globalThis.IntersectionObserver = originalIO;
});

function makeItems(count: number): Item[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `item-${index + 1}`,
    label: `Row ${index + 1}`,
  }));
}

function baseProps(items: readonly Item[]) {
  return {
    items,
    getKey: (item: Item) => item.id,
    renderItem: (item: Item) => <p>{item.label}</p>,
    hasNextPage: true,
    isFetchingNextPage: false,
    onLoadMore: vi.fn(),
    loadMoreLabel: "Load more",
    loadingMoreLabel: "Loading more",
    retryLabel: "Retry",
    endLabel: "You're all caught up",
    nextPageErrorLabel: "Couldn't load more",
    showEarlierLabel: "Show earlier items",
    showLatestLabel: "Show latest",
    hiddenEarlierLabel: (count: number) => `${count} earlier items hidden`,
    ariaLabel: "Test feed",
  };
}

function renderedItems(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("[data-feed-item]")).map(
    (node) => node.getAttribute("data-feed-item") ?? "",
  );
}

describe("InfiniteFeed (P12-05, AppFlow §7.3)", () => {
  it("de-duplicates items by stable id", () => {
    const items: Item[] = [
      { id: "a", label: "First" },
      { id: "a", label: "First duplicate" },
      { id: "b", label: "Second" },
    ];
    const props = baseProps(items);
    const { container } = render(<InfiniteFeed {...props} />);
    expect(renderedItems(container)).toEqual(["a", "b"]);
    expect(screen.getByText("First")).toBeTruthy();
    expect(screen.queryByText("First duplicate")).toBeNull();
  });

  it("ignores rapid intersection events for the same cursor", async () => {
    const props = baseProps(makeItems(2));
    const { rerender } = render(<InfiniteFeed {...props} />);
    const observer = FakeIntersectionObserver.instances[0];
    expect(observer).toBeDefined();

    act(() => {
      observer?.trigger(true);
      observer?.trigger(true);
      observer?.trigger(true);
    });
    expect(props.onLoadMore).toHaveBeenCalledTimes(1);

    // The fallback button is guarded too while the request is pending.
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(props.onLoadMore).toHaveBeenCalledTimes(1);

    // The parent finishes the request → the next trigger loads the next page.
    rerender(<InfiniteFeed {...props} isFetchingNextPage />);
    rerender(<InfiniteFeed {...props} isFetchingNextPage={false} />);
    act(() => {
      observer?.trigger(true);
    });
    expect(props.onLoadMore).toHaveBeenCalledTimes(2);
  });

  it("keeps loaded items visible when the next page fails and retries", async () => {
    const onRetry = vi.fn();
    const props = baseProps(makeItems(3));
    const { container } = render(
      <InfiniteFeed {...props} isFetchNextPageError onRetry={onRetry} />,
    );
    expect(renderedItems(container)).toEqual(["item-1", "item-2", "item-3"]);
    expect(screen.getByRole("alert").textContent).toContain(
      "Couldn't load more",
    );
    const buttons = screen.getAllByRole("button", { name: "Retry" });
    expect(buttons.length).toBeGreaterThan(0);
    await userEvent.click(buttons[0]!);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(renderedItems(container)).toHaveLength(3);
  });

  it("resets the cursor/window state when filters change", () => {
    const props = baseProps(makeItems(3));
    const { container, rerender } = render(
      <InfiniteFeed {...props} resetKey="filter-a" />,
    );
    expect(renderedItems(container)).toEqual(["item-1", "item-2", "item-3"]);

    // A pending trigger from the previous filter must not block the new query.
    act(() => {
      FakeIntersectionObserver.instances[0]?.trigger(true);
    });
    expect(props.onLoadMore).toHaveBeenCalledTimes(1);

    const filtered: Item[] = [{ id: "fresh", label: "Fresh result" }];
    rerender(<InfiniteFeed {...props} items={filtered} resetKey="filter-b" />);
    expect(renderedItems(container)).toEqual(["fresh"]);
    expect(screen.queryByText("Row 1")).toBeNull();

    act(() => {
      FakeIntersectionObserver.instances[0]?.trigger(true);
    });
    expect(props.onLoadMore).toHaveBeenCalledTimes(2);
  });

  it("windows long feeds beyond 200 items and can reveal earlier items", async () => {
    const props = baseProps(makeItems(250));
    const { container } = render(<InfiniteFeed {...props} />);
    const visible = renderedItems(container);
    expect(visible).toHaveLength(200);
    expect(visible[0]).toBe("item-51");
    expect(screen.getByText("50 earlier items hidden")).toBeTruthy();

    await userEvent.click(
      screen.getByRole("button", { name: "Show earlier items" }),
    );
    const earlier = renderedItems(container);
    expect(earlier[0]).toBe("item-1");
    expect(earlier).toHaveLength(200);

    await userEvent.click(screen.getByRole("button", { name: "Show latest" }));
    expect(renderedItems(container)[0]).toBe("item-51");
  });

  it("renders loading, empty and end states", () => {
    const loadingProps = baseProps([]);
    const { rerender, container } = render(
      <InfiniteFeed
        {...loadingProps}
        isLoading
        loadingFallback={<p>Loading skeleton</p>}
        emptyState={<p>Nothing here yet</p>}
      />,
    );
    expect(screen.getByText("Loading skeleton")).toBeTruthy();

    rerender(
      <InfiniteFeed
        {...loadingProps}
        isLoading={false}
        loadingFallback={<p>Loading skeleton</p>}
        emptyState={<p>Nothing here yet</p>}
      />,
    );
    expect(screen.getByText("Nothing here yet")).toBeTruthy();

    rerender(
      <InfiniteFeed
        {...loadingProps}
        items={makeItems(1)}
        hasNextPage={false}
        isLoading={false}
        emptyState={<p>Nothing here yet</p>}
      />,
    );
    expect(renderedItems(container)).toEqual(["item-1"]);
    expect(screen.getByText("You're all caught up")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });
});
