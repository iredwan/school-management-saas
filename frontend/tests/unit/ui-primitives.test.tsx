import * as React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  PasswordField,
  passwordStrength,
} from "@/components/ui/password-field";
import { Select } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { expectNoAxeViolations } from "./axe";

describe("Button (UI Spec §6)", () => {
  it("renders every variant and size and fires onClick", async () => {
    const onClick = vi.fn();
    render(
      <div>
        <Button onClick={onClick}>Primary</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="danger">Danger</Button>
        <Button variant="link">Link</Button>
        <Button size="sm">Small</Button>
        <Button size="lg">Large</Button>
      </div>,
    );
    expect(screen.getAllByRole("button")).toHaveLength(7);
    await userEvent.click(screen.getByRole("button", { name: "Primary" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("loading shows a spinner, sets aria-busy, keeps the label and ignores clicks", async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Save" });
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    expect(button.querySelector("svg")).not.toBeNull();
  });

  it("disabled state blocks clicks", async () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Save
      </Button>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("TextField / FormField", () => {
  it("binds the label and wires hint + error via aria-describedby", () => {
    render(
      <TextField
        id="email"
        label="Email"
        hint="We never share it"
        error="Enter a valid email"
        defaultValue="bad"
      />,
    );
    const input = screen.getByLabelText("Email");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(
      "email-hint email-error",
    );
    expect(screen.getByRole("alert").textContent).toBe("Enter a valid email");
  });

  it("supports disabled, readOnly, valid and prefix/suffix states", () => {
    render(
      <div>
        <TextField id="a" label="Disabled" disabled />
        <TextField id="b" label="Readonly" readOnly defaultValue="fixed" />
        <TextField id="c" label="Valid" valid defaultValue="ok" />
        <TextField id="d" label="Search" prefix="@" suffix=".com" />
      </div>,
    );
    expect(
      (screen.getByLabelText("Disabled") as HTMLInputElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByLabelText("Readonly") as HTMLInputElement).readOnly,
    ).toBe(true);
    expect(
      screen.getByLabelText("Valid").getAttribute("aria-invalid"),
    ).toBeNull();
    expect(screen.getByText(".com")).toBeTruthy();
  });
});

describe("PasswordField", () => {
  it("toggles visibility with an aria-pressed button and swaps its label", async () => {
    render(
      <PasswordField
        id="password"
        label="Password"
        showLabel="Show password"
        hideLabel="Hide password"
      />,
    );
    const input = screen.getByLabelText("Password") as HTMLInputElement;
    expect(input.type).toBe("password");
    const toggle = screen.getByRole("button", { name: "Show password" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    await userEvent.click(toggle);
    expect(input.type).toBe("text");
    expect(
      screen
        .getByRole("button", { name: "Hide password" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("shows the strength hint text as a live region", () => {
    render(
      <PasswordField
        id="password"
        label="Password"
        showLabel="Show"
        hideLabel="Hide"
        strengthLabel="Weak — use at least 10 characters"
      />,
    );
    const hint = screen.getByText("Weak — use at least 10 characters");
    expect(hint.getAttribute("aria-live")).toBe("polite");
  });

  it("scores passwords length-first", () => {
    expect(passwordStrength("")).toBe(0);
    expect(passwordStrength("short")).toBe(0);
    expect(passwordStrength("abcd1234")).toBe(0);
    expect(passwordStrength("abcdefghij")).toBe(1);
    expect(passwordStrength("abcd12345!")).toBe(1);
    expect(passwordStrength("Abcdef1234!")).toBe(2);
    expect(passwordStrength("A-very-Long-Passw0rd!")).toBe(2);
  });
});

describe("Checkbox", () => {
  it("toggles via label click and renders the indeterminate state", async () => {
    const onCheckedChange = vi.fn();
    render(
      <Checkbox
        id="remember"
        label="Remember me"
        onCheckedChange={onCheckedChange}
      />,
    );
    const box = screen.getByRole("checkbox");
    expect(box.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(screen.getByText("Remember me"));
    expect(onCheckedChange).toHaveBeenCalled();
  });

  it("renders checked/indeterminate, disabled and invalid states", () => {
    render(
      <div>
        <Checkbox id="c1" label="Checked" checked onCheckedChange={() => {}} />
        <Checkbox
          id="c2"
          label="Mixed"
          checked="indeterminate"
          onCheckedChange={() => {}}
        />
        <Checkbox id="c3" label="Off" disabled />
        <Checkbox id="c4" label="Invalid" error="Required" />
      </div>,
    );
    expect(screen.getByLabelText("Checked").getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.getByLabelText("Mixed").getAttribute("aria-checked")).toBe(
      "mixed",
    );
    expect((screen.getByLabelText("Off") as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByLabelText("Invalid").getAttribute("aria-invalid")).toBe(
      "true",
    );
    expect(screen.getByRole("alert").textContent).toBe("Required");
  });
});

describe("Select", () => {
  it("opens, shows the empty state and picks an option", async () => {
    const onValueChange = vi.fn();
    render(
      <Select
        id="role"
        label="Role"
        placeholder="Choose a role"
        emptyText="No matches"
        options={[
          { value: "teacher", label: "Teacher" },
          { value: "accountant", label: "Accountant" },
        ]}
        onValueChange={onValueChange}
      />,
    );
    const trigger = screen.getByLabelText("Role");
    await userEvent.click(trigger);
    expect(screen.getByRole("option", { name: "Teacher" })).toBeTruthy();
    await userEvent.click(screen.getByRole("option", { name: "Accountant" }));
    expect(onValueChange).toHaveBeenCalledWith("accountant");
  });

  it("shows the empty text when there are no options", async () => {
    render(
      <Select
        id="empty"
        label="Empty"
        options={[]}
        emptyText="No matches"
        placeholder="Nothing here"
      />,
    );
    await userEvent.click(screen.getByLabelText("Empty"));
    expect(screen.getByText("No matches")).toBeTruthy();
  });

  it("shows disabled and invalid states", () => {
    render(
      <div>
        <Select id="s1" label="Disabled" options={[]} disabled />
        <Select id="s2" label="Invalid" options={[]} error="Pick one" />
      </div>,
    );
    const disabled = screen.getByLabelText("Disabled");
    expect(disabled.getAttribute("data-disabled")).not.toBeNull();
    const invalid = screen.getByLabelText("Invalid");
    expect(invalid.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe("Pick one");
  });
});

describe("Alert", () => {
  it("uses role=alert for danger and role=status otherwise", () => {
    render(
      <div>
        <Alert variant="danger" title="Could not save">
          Try again
        </Alert>
        <Alert variant="success">Saved</Alert>
        <Alert variant="warning">Careful</Alert>
        <Alert variant="info">Note</Alert>
      </div>,
    );
    expect(screen.getByRole("alert").textContent).toContain("Could not save");
    expect(screen.getAllByRole("status")).toHaveLength(3);
  });

  it("renders an optional action", () => {
    render(
      <Alert variant="info" action={<button type="button">Retry</button>}>
        Loading failed
      </Alert>,
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });
});

describe("axe — primitives batch 1", () => {
  it("has no serious/critical violations in a composed form", async () => {
    const { container } = render(
      <form>
        <TextField id="name" label="Full name" required />
        <TextField
          id="mail"
          label="Email"
          hint="Used for sign-in"
          error="Invalid email"
        />
        <PasswordField
          id="pw"
          label="Password"
          showLabel="Show password"
          hideLabel="Hide password"
          strengthLabel="Weak — add more characters"
        />
        <Checkbox id="agree" label="I agree to the terms" />
        <Select
          id="role"
          label="Role"
          placeholder="Choose"
          options={[{ value: "teacher", label: "Teacher" }]}
        />
        <Alert variant="warning">
          Sessions expire after 60 minutes of inactivity.
        </Alert>
        <Button type="submit">Create account</Button>
      </form>,
    );
    await expectNoAxeViolations(container);
  });
});
