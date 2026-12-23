import { expect, test } from "@playwright/test";
import {
  registerAndVerify,
  useEnglishLocale,
  waitForMailMatching,
} from "./helpers";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const OLD_PASSWORD = "E2e-Password-1!";
const NEW_PASSWORD = "«FREEPI_SECRET:SECRET_895»";

test("forgot password → reset link → token stripped → login with new password", async ({
  page,
}) => {
  await useEnglishLocale(page, BASE_URL);
  const email = `e2e.reset.${Date.now()}@example.test`;

  await registerAndVerify(page, {
    email,
    password: OLD_PASSWORD,
    name: "Reset User",
    schoolName: "Reset Test School",
  });

  await page.goto("/forgot-password");
  await expect(
    page.getByRole("heading", { name: "Reset your password" }),
  ).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(
    page.getByText("If an account exists, we sent a link."),
  ).toBeVisible();

  const mailBody = await waitForMailMatching(email, /reset-password\?token=/);
  const flat = mailBody.replace(/&amp;/g, "&").replace(/\s+/g, " ");
  const marker = "reset-password?token=";
  const at = flat.indexOf(marker);
  const link = at >= 0 ? BASE_URL + "/" + flat.slice(at).split(" ")[0] : "";
  expect(link).toBeTruthy();

  await page.goto(link as string);
  // AppFlow §4: the token is removed from the URL immediately after load.
  await expect(page).toHaveURL(/\/reset-password$/);
  await expect(
    page.getByRole("heading", { name: "Choose a new password" }),
  ).toBeVisible();

  await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("Confirm password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Save password" }).click();

  await expect(page).toHaveURL(/\/login\?reset=1/);
  await expect(page.getByText("Password updated")).toBeVisible();

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);
});

test("auth error page explains the OAuth error code", async ({ page }) => {
  await useEnglishLocale(page, BASE_URL);
  await page.goto("/auth/error?code=state_mismatch");
  await expect(
    page.getByText(
      "The sign-in request expired or didn't match. Please try again.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Back to sign in" }),
  ).toBeVisible();
});

test("static status pages render", async ({ page }) => {
  await useEnglishLocale(page, BASE_URL);
  for (const [path, heading] of [
    ["/403", "No permission (403)"],
    ["/404", "Page not found (404)"],
    ["/500", "Server error (500)"],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  }
});
