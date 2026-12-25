import { expect, test, type APIRequestContext } from "@playwright/test";
import { registerAndVerify, useEnglishLocale } from "./helpers";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const API = "http://localhost:4000/api/v1";

async function apiLogin(
  request: APIRequestContext,
  email: string,
  password: string,
): Promise<void> {
  const csrfResponse = await request.get(`${API}/auth/csrf`);
  const csrf = ((await csrfResponse.json()) as { data: { csrfToken: string } })
    .data.csrfToken;
  const response = await request.post(`${API}/auth/login`, {
    data: { email, password },
    headers: { "x-csrf-token": csrf, origin: BASE_URL },
  });
  expect(response.status()).toBe(200);
}

test("profile: sessions, password change, theme and language", async ({
  page,
  request,
}) => {
  await useEnglishLocale(page, BASE_URL);
  const email = `e2e.profile.${Date.now()}@example.test`;
  const oldPassword = "E2e-Password-1!";
  const newPassword = "OLD_PASSWORD,\n";

  await registerAndVerify(page, {
    email,
    password: oldPassword,
    name: "Profile User",
    schoolName: "Profile Test School",
  });

  // A second session in a separate cookie jar (API only).
  await apiLogin(request, email, oldPassword);

  await page.getByRole("button", { name: "Profile menu" }).click();
  await page.getByRole("menuitem", { name: "Profile" }).click();
  await expect(page).toHaveURL(/\/app\/profile/);
  await expect(
    page.getByRole("heading", { name: "Profile", exact: true }),
  ).toBeVisible();

  // Sessions: current device + the API session.
  await expect(page.getByText("This device")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Revoke session on/ }),
  ).toHaveCount(2);
  await page
    .getByRole("button", { name: "Sign out all other sessions" })
    .click();
  await expect(page.getByText("Signed out 1 other sessions")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Revoke session on/ }),
  ).toHaveCount(1);

  // Password change (revokes other sessions server-side).
  await page.getByLabel("Current password").fill(oldPassword);
  await page.getByLabel("New password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm new password").fill(newPassword);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(
    page.getByText("Password changed. Your other sessions were signed out."),
  ).toBeVisible();

  // Theme preference: dark.
  await page.getByRole("combobox", { name: "Theme" }).click();
  await page.getByRole("option", { name: "Dark" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.getAttribute("data-theme")),
    )
    .toBe("dark");

  // Language: switch to Bengali and back to English.
  await page.getByRole("combobox", { name: "Language" }).click();
  await page.getByRole("option", { name: "বাংলা" }).click();
  await expect(
    page.getByRole("heading", { name: "প্রোফাইল", exact: true }),
  ).toBeVisible();
  await page.getByRole("combobox", { name: "ভাষা" }).click();
  await page.getByRole("option", { name: "English" }).click();
  await expect(
    page.getByRole("heading", { name: "Profile", exact: true }),
  ).toBeVisible();
});
