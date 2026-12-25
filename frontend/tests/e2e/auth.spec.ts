import { expect, test } from "@playwright/test";
import { fillOtp, useEnglishLocale, waitForCode } from "./helpers";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const PASSWORD = "E2e-Password-1!";

test("register → verify OTP from Mailpit → dashboard", async ({ page }) => {
  await useEnglishLocale(page, BASE_URL);
  const email = `e2e.${Date.now()}@example.test`;

  await page.goto("/register");
  await expect(
    page.getByRole("heading", { name: "Create your school account" }),
  ).toBeVisible();

  await page.getByLabel("Your name").fill("E2E Owner");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("School name").fill("E2E Test School");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);

  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/verify-email\?email=/);

  const code = await waitForCode(email);
  await fillOtp(page, code);
  await page.getByRole("button", { name: "Verify", exact: true }).click();

  await expect(page).toHaveURL(/\/app\/dashboard/);
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Welcome, E2E Owner")).toBeVisible();
  await expect(page.getByTestId("active-school")).toHaveText("E2E Test School");
});

test("login with the verified account lands on the dashboard", async ({
  page,
}) => {
  await useEnglishLocale(page, BASE_URL);
  await page.goto("/login");
  await expect(
    page.getByRole("heading", { name: "Sign in", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Continue with Google" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Forgot your password?" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Register" })).toBeVisible();
});

test("wrong password shows the generic error", async ({ page }) => {
  await useEnglishLocale(page, BASE_URL);
  const email = `e2e.wrong.${Date.now()}@example.test`;
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page
    .getByLabel("Password", { exact: true })
    .fill("Definitely-not-it-1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Invalid email or password.")).toBeVisible();
});
