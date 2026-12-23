import * as React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { describe, expect, it, vi } from "vitest";
import { Avatar, initialsOf } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogTrigger,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Toaster } from "@/components/ui/toast";
import { expectNoAxeViolations } from "./axe";

describe("Dialog / ConfirmDialog", () => {
  it("opens, traps focus, closes on Esc and restores focus", async () => {
    const user = userEvent.setup();
    function Harness() {
      const [open, setOpen] = React.useState(false);
      return (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button>Open dialog</Button>
          </DialogTrigger>
          <DialogContent
            title="Dialog title"
            description="Dialog description"
            closeLabel="Close dialog"
            footer={<Button>Save</Button>}
          >
            <p>Dialog body</p>
          </DialogContent>
        </Dialog>
      );
    }
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Open dialog" });
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog");
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    expect(dialog.getAttribute("aria-describedby")).toBeTruthy();
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Focus trap: tabbing never leaves the dialog.
    for (let i = 0; i < 6; i += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it("ConfirmDialog focuses Cancel by default for destructive actions", async () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        onOpenChange={() => {}}
        title="Delete student?"
        description="This cannot be undone."
        confirmLabel="Delete"
        cancelLabel="Cancel"
        closeLabel="Close"
        destructive
        onConfirm={onConfirm}
      />,
    );
    const cancel = screen.getByRole("button", { name: "Cancel" });
    const confirm = screen.getByRole("button", { name: "Delete" });
    expect(document.activeElement).toBe(cancel);
    expect(confirm.className).toContain("bg-danger");
    await userEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("ConfirmDialog loading state disables confirm and keeps aria-busy", () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        onOpenChange={() => {}}
        title="Confirm"
        description="Are you sure?"
        confirmLabel="Yes"
        cancelLabel="No"
        closeLabel="Close"
        loading
        onConfirm={onConfirm}
      />,
    );
    const confirm = screen.getByRole("button", { name: "Yes" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    expect(confirm.getAttribute("aria-busy")).toBe("true");
  });

  it("has no serious/critical axe violations while open", async () => {
    const { container } = render(
      <Dialog open onOpenChange={() => {}}>
        <DialogContent
          title="Confirm"
          description="Please review"
          closeLabel="Close"
          footer={<Button>Accept</Button>}
        >
          <p>Details</p>
        </DialogContent>
      </Dialog>,
    );
    await expectNoAxeViolations(document.body);
    expect(container).toBeTruthy();
  });
});

describe("Toast (sonner)", () => {
  it("renders success / info / error toasts with an accessible live region", async () => {
    render(<Toaster />);
    await act(async () => {
      toast.success("Saved successfully");
      toast.error("Something failed");
      toast.info("Heads up");
    });
    expect(await screen.findByText("Saved successfully")).toBeTruthy();
    expect(screen.getByText("Something failed")).toBeTruthy();
    expect(screen.getByText("Heads up")).toBeTruthy();
    const liveRegions = document.querySelectorAll("[aria-live]");
    expect(liveRegions.length).toBeGreaterThan(0);
  });
});

describe("Skeleton / EmptyState / ErrorState", () => {
  it("Skeleton variants are decorative and motion-safe", () => {
    const { container } = render(
      <div>
        <Skeleton variant="text" />
        <Skeleton variant="row" />
        <Skeleton variant="card" />
        <Skeleton variant="circle" />
      </div>,
    );
    const skeletons = container.querySelectorAll("[data-skeleton]");
    expect(skeletons).toHaveLength(4);
    for (const node of skeletons) {
      expect(node.getAttribute("aria-hidden")).toBe("true");
      expect(node.className).toContain("motion-safe:animate-pulse");
    }
  });

  it("EmptyState renders icon, title, description and CTA", () => {
    render(
      <EmptyState
        icon={<span>icon</span>}
        title="No students yet"
        description="Add your first student to get started."
        action={<Button>Add student</Button>}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "No students yet" }),
    ).toBeTruthy();
    expect(
      screen.getByText("Add your first student to get started."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add student" })).toBeTruthy();
  });

  it("ErrorState shows Retry, request id and copies it", async () => {
    const onRetry = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(
      <ErrorState
        title="Could not load"
        description="Try again in a moment."
        requestId="req-123"
        retryLabel="Retry"
        onRetry={onRetry}
        copyLabel="Copy request id"
        copiedLabel="Copied"
      />,
    );
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("req-123")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    await userEvent.click(
      screen.getByRole("button", { name: "Copy request id" }),
    );
    expect(writeText).toHaveBeenCalledWith("req-123");
    expect(await screen.findByText("Copied")).toBeTruthy();
  });
});

describe("Tabs", () => {
  it("supports keyboard navigation with roving focus and aria-selected", async () => {
    const user = userEvent.setup();
    render(
      <Tabs defaultValue="one">
        <TabsList>
          <TabsTrigger value="one">One</TabsTrigger>
          <TabsTrigger value="two">Two</TabsTrigger>
        </TabsList>
        <TabsContent value="one">Panel one</TabsContent>
        <TabsContent value="two">Panel two</TabsContent>
      </Tabs>,
    );
    const one = screen.getByRole("tab", { name: "One" });
    expect(one.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Panel one")).toBeTruthy();

    one.focus();
    await user.keyboard("{ArrowRight}");
    const two = screen.getByRole("tab", { name: "Two" });
    expect(document.activeElement).toBe(two);
    expect(two.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Panel two")).toBeTruthy();
  });
});

describe("StatusBadge / Avatar", () => {
  it("StatusBadge always renders an icon plus the text label", () => {
    render(
      <div>
        <StatusBadge variant="success">Paid</StatusBadge>
        <StatusBadge variant="warning">Pending</StatusBadge>
        <StatusBadge variant="danger">Absent</StatusBadge>
        <StatusBadge variant="info">Draft</StatusBadge>
        <StatusBadge>Neutral</StatusBadge>
      </div>,
    );
    for (const label of ["Paid", "Pending", "Absent", "Draft", "Neutral"]) {
      const badge = screen.getByText(label).parentElement;
      expect(badge?.querySelector("svg")).not.toBeNull();
    }
    expect(screen.getByText("Paid").parentElement?.className).toContain(
      "text-success",
    );
  });

  it("Avatar falls back to initials and recovers from an image error", () => {
    expect(initialsOf("Rahim Uddin")).toBe("RU");
    expect(initialsOf("  ")).toBe("?");
    const { rerender } = render(<Avatar name="Rahim Uddin" />);
    expect(screen.getByRole("img", { name: "Rahim Uddin" }).textContent).toBe(
      "RU",
    );

    rerender(<Avatar name="Rahim Uddin" src="/photo.jpg" />);
    const image = screen.getByRole("img", {
      name: "Rahim Uddin",
    }) as HTMLImageElement;
    expect(image.tagName).toBe("IMG");
    fireEvent.error(image);
    expect(screen.getByRole("img", { name: "Rahim Uddin" }).textContent).toBe(
      "RU",
    );
  });
});
