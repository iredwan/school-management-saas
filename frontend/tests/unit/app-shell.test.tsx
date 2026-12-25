import * as React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthMe, MembershipRole } from "@sms/contracts/auth";
import { permissionsForRole } from "@sms/contracts/permissions";
import en from "@/i18n/messages/en.json";
import { AppShell } from "@/components/layout/app-shell";
import { expectNoAxeViolations } from "./axe";

vi.mock("next/navigation", () => ({
  usePathname: () => "/app/dashboard",
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

function makeMe(role: MembershipRole, membershipCount = 1): AuthMe {
  const memberships = Array.from({ length: membershipCount }, (_, index) => ({
    schoolId: `0190a5f0-0000-7000-8000-00000000000${index + 1}`,
    schoolName: `School ${index + 1}`,
    role,
    status: "active" as const,
  }));
  return {
    user: {
      id: "0190a5f0-0000-7000-8000-000000000099",
      email: "user@school.test",
      name: "Rahim Uddin",
      locale: "en",
      emailVerified: true,
      platformRole: "none",
    },
    memberships,
    activeSchoolId: memberships[0]?.schoolId ?? null,
    permissions: permissionsForRole(role),
    support: null,
  };
}

function renderShell(
  props: Partial<React.ComponentProps<typeof AppShell>> & { me: AuthMe },
) {
  const { me, ...rest } = props;
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      <AppShell me={me} onSignOut={rest.onSignOut ?? (() => {})} {...rest}>
        <p>Page content</p>
      </AppShell>
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  document.cookie = "sms_theme=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  document.documentElement.setAttribute("data-theme", "light");
});

describe("AppShell — keyboard navigation & landmarks", () => {
  it("puts the skip link first and moves focus to main content", async () => {
    const user = userEvent.setup();
    renderShell({ me: makeMe("school_admin") });

    expect(screen.getByRole("banner")).toBeTruthy();
    expect(screen.getByRole("main")).toBeTruthy();

    await user.tab();
    const skip = screen.getByRole("link", { name: "Skip to content" });
    expect(document.activeElement).toBe(skip);

    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });

  it("marks the active nav item with aria-current and filters by permission", async () => {
    const user = userEvent.setup();
    const { unmount } = renderShell({ me: makeMe("school_admin") });
    const adminNav = screen.getAllByRole("navigation", {
      name: "Main navigation",
    })[0]!;
    expect(
      within(adminNav)
        .getByRole("link", { name: "Dashboard" })
        .getAttribute("aria-current"),
    ).toBe("page");
    expect(
      within(adminNav).getAllByRole("link", { name: "Users" }).length,
    ).toBeGreaterThan(0);
    unmount();

    renderShell({ me: makeMe("teacher") });
    const teacherNav = screen.getAllByRole("navigation", {
      name: "Main navigation",
    })[0]!;
    expect(
      within(teacherNav).queryByRole("link", { name: "Users" }),
    ).toBeNull();
    expect(
      within(teacherNav).getByRole("link", { name: "Students" }),
    ).toBeTruthy();
    expect(
      within(teacherNav).getByRole("link", { name: "Profile" }),
    ).toBeTruthy();
    expect(user).toBeTruthy();
  });

  it("has no serious/critical axe violations", async () => {
    const { container } = renderShell({ me: makeMe("school_admin") });
    await expectNoAxeViolations(container);
  });
});

describe("AppShell — mobile drawer", () => {
  it("opens from the menu button, focuses the close button, closes on Esc and restores focus", async () => {
    const user = userEvent.setup();
    renderShell({ me: makeMe("school_admin") });

    const menuButton = screen.getByRole("button", { name: "Open menu" });
    expect(menuButton.getAttribute("aria-expanded")).toBe("false");

    await user.click(menuButton);
    const dialog = await screen.findByRole("dialog", {
      name: "Main navigation",
    });
    expect(dialog).toBeTruthy();
    expect(document.activeElement).toBe(
      within(dialog).getByRole("button", { name: "Close menu" }),
    );

    await user.keyboard("{Escape}");
    expect(
      screen.queryByRole("dialog", { name: "Main navigation" }),
    ).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Open menu" }),
    );
  });
});

describe("AppShell — theme toggle & school switcher", () => {
  it("cycles system → light → dark and updates data-theme + cookie", async () => {
    const user = userEvent.setup();
    document.documentElement.setAttribute("data-theme", "light");
    renderShell({ me: makeMe("school_admin") });

    await user.click(screen.getByRole("button", { name: "Theme: System" }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(document.cookie).toContain("sms_theme=light");
    expect(screen.getByRole("button", { name: "Theme: Light" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Theme: Light" }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.cookie).toContain("sms_theme=dark");
    expect(screen.getByRole("button", { name: "Theme: Dark" })).toBeTruthy();
  });

  it("shows the school switcher only with more than one membership", async () => {
    const onSwitchSchool = vi.fn();
    const { unmount } = renderShell({
      me: makeMe("school_admin", 2),
      onSwitchSchool,
    });
    const switcher = screen.getByLabelText(
      "Switch school",
    ) as HTMLSelectElement;
    expect(switcher.options).toHaveLength(2);
    await userEvent.selectOptions(
      switcher,
      "0190a5f0-0000-7000-8000-000000000002",
    );
    expect(onSwitchSchool).toHaveBeenCalledWith(
      "0190a5f0-0000-7000-8000-000000000002",
    );
    expect(screen.getByTestId("active-school").textContent).toBe("School 1");
    unmount();

    renderShell({ me: makeMe("school_admin", 1) });
    expect(screen.queryByLabelText("Switch school")).toBeNull();
  });

  it("signs out from the profile menu", async () => {
    const onSignOut = vi.fn();
    renderShell({ me: makeMe("school_admin"), onSignOut });
    await userEvent.click(screen.getByRole("button", { name: "Profile menu" }));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Sign out" }),
    );
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});

describe("AppShell — idle timeout", () => {
  it("shows the warning 5 minutes before idle and signs out at expiry", () => {
    vi.useFakeTimers();
    try {
      const onSignOut = vi.fn();
      const onExtendSession = vi.fn();
      renderShell({
        me: makeMe("school_admin"),
        onSignOut,
        onExtendSession,
        idleTimeoutMs: 60 * 60 * 1000,
        idleWarningMs: 5 * 60 * 1000,
      });

      expect(screen.queryByRole("dialog")).toBeNull();
      act(() => {
        vi.advanceTimersByTime(55 * 60 * 1000);
      });
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(screen.getByText("Are you still there?")).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Stay signed in" }));
      expect(onExtendSession).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("dialog")).toBeNull();

      act(() => {
        vi.advanceTimersByTime(60 * 60 * 1000);
      });
      expect(onSignOut).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
