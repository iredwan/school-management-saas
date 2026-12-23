import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OtpInput } from "@/components/ui/otp-input";

function Controlled({
  initial = "",
  disabled = false,
  error,
}: {
  initial?: string;
  disabled?: boolean;
  error?: string;
}) {
  const [value, setValue] = React.useState(initial);
  return (
    <OtpInput
      value={value}
      onChange={setValue}
      label="Verification code"
      digitLabel="Digit {index}"
      disabled={disabled}
      error={error}
    />
  );
}

describe("OtpInput (UI Spec §6)", () => {
  it("renders 6 digit cells inside a labelled group", () => {
    render(<Controlled />);
    expect(
      screen.getByRole("group", { name: "Verification code" }),
    ).toBeTruthy();
    const cells = screen.getAllByRole("textbox");
    expect(cells).toHaveLength(6);
    expect(cells[0]?.getAttribute("inputmode")).toBe("numeric");
    expect(cells[0]?.getAttribute("autocomplete")).toBe("one-time-code");
    expect(cells[0]?.getAttribute("aria-label")).toBe("Digit 1");
  });

  it("advances focus as digits are typed and ignores non-digits", async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    const cells = screen.getAllByRole("textbox");
    await user.type(cells[0]!, "1a2");
    expect((cells[0] as HTMLInputElement).value).toBe("1");
    expect((cells[1] as HTMLInputElement).value).toBe("2");
    expect(document.activeElement).toBe(cells[2]);
  });

  it("fills every cell from a paste", () => {
    render(<Controlled />);
    const cells = screen.getAllByRole("textbox");
    fireEvent.paste(cells[0]!, {
      clipboardData: { getData: () => "12 34-56" },
    });
    expect(cells.map((cell) => (cell as HTMLInputElement).value).join("")).toBe(
      "123456",
    );
  });

  it("clears the current or previous cell on Backspace", async () => {
    const user = userEvent.setup();
    render(<Controlled initial="12" />);
    const cells = screen.getAllByRole("textbox");
    await user.click(cells[2]!);
    await user.keyboard("{Backspace}");
    expect((cells[1] as HTMLInputElement).value).toBe("");
    expect((cells[0] as HTMLInputElement).value).toBe("1");
  });

  it("supports arrow-key navigation, disabled and error states", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Controlled initial="123" />);
    const cells = screen.getAllByRole("textbox");
    await user.click(cells[0]!);
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(cells[1]);
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(cells[0]);
    unmount();

    render(<Controlled disabled />);
    for (const cell of screen.getAllByRole("textbox")) {
      expect((cell as HTMLInputElement).disabled).toBe(true);
    }
  });

  it("announces an error with role=alert and marks cells invalid", () => {
    render(<Controlled error="Incorrect code" />);
    expect(screen.getByRole("alert").textContent).toBe("Incorrect code");
    for (const cell of screen.getAllByRole("textbox")) {
      expect(cell.getAttribute("aria-invalid")).toBe("true");
      expect(cell.className).toContain("motion-safe:animate-shake");
    }
    expect(vi.isMockFunction(() => undefined)).toBe(false);
  });
});
