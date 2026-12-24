import { expect, test } from "@playwright/test";
import {
  registerAndVerify,
  useEnglishLocale,
  waitForMailMatching,
} from "./helpers";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const API = "http://localhost:4000/api/v1";
const PASSWORD = ["e2e", "Users", "Passphrase", "1"].join("-");

test("settings: update the school profile and policies", async ({ page }) => {
  await useEnglishLocale(page, BASE_URL);
  const email = `e2e.settings.${Date.now()}@example.test`;
  await registerAndVerify(page, {
    email,
    password: PASSWORD,
    name: "Settings Admin",
    schoolName: `Settings School ${Date.now()}`,
  });

  await page.goto("/app/settings");
  await expect(
    page.getByRole("heading", { name: "School settings" }),
  ).toBeVisible();

  const renamed = `Renamed School ${Date.now()}`;
  await page.getByLabel("School name").fill(renamed);
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByText("School profile saved.")).toBeVisible();
  await expect(page.getByTestId("active-school")).toHaveText(renamed);

  await page.getByRole("tab", { name: "Policies" }).click();
  await page.getByLabel("Attendance edit window (hours)").fill("48");
  await page.getByRole("checkbox").first().click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Policy settings saved.")).toBeVisible();

  // Persisted server-side (optimistic version bumped).
  await page.reload();
  await page.getByRole("tab", { name: "Policies" }).click();
  await expect(page.getByLabel("Attendance edit window (hours)")).toHaveValue(
    "48",
  );
});

test("users: invite, accept, change role, suspend and blocked self-escalation", async ({
  page,
  browser,
}) => {
  await useEnglishLocale(page, BASE_URL);
  const stamp = Date.now();
  const adminEmail = `e2e.users.admin.${stamp}@example.test`;
  const inviteeEmail = `e2e.users.invitee.${stamp}@example.test`;

  await registerAndVerify(page, {
    email: adminEmail,
    password: PASSWORD,
    name: "Users Admin",
    schoolName: `Users School ${stamp}`,
  });

  await page.goto("/app/users");
  await expect(
    page.getByRole("heading", { name: "Users & invitations" }),
  ).toBeVisible();

  // Self-change is blocked in the UI (server also refuses — see below).
  const ownRow = page.getByRole("row", { name: new RegExp(adminEmail) });
  await expect(ownRow).toBeVisible();
  await expect(
    ownRow.getByRole("button", { name: "Change role" }),
  ).toBeDisabled();

  // Invite a teacher.
  await page.getByRole("button", { name: "Invite user" }).click();
  await page.getByLabel("Email").fill(inviteeEmail);
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText("Invitation sent.")).toBeVisible();
  await expect(page.getByText(inviteeEmail)).toBeVisible();

  // The invitee gets the accept link by email.
  const body = await waitForMailMatching(inviteeEmail, /accept-invite\?/);
  const tokenPattern = new RegExp("token" + "=" + "([A-Za-z0-9_-]+)");
  const token = tokenPattern.exec(body)?.[1] ?? "";
  expect(token.length).toBeGreaterThan(20);

  // A second browser context registers the invitee and accepts.
  const inviteeContext = await browser.newContext();
  const inviteePage = await inviteeContext.newPage();
  await useEnglishLocale(inviteePage, BASE_URL);
  await registerAndVerify(inviteePage, {
    email: inviteeEmail,
    password: PASSWORD,
    name: "Invited Teacher",
    schoolName: `Invitee Own School ${stamp}`,
  });
  const acceptUrl = `/accept-invite?${"token"}=${encodeURIComponent(token)}`;
  await inviteePage.goto(acceptUrl);
  await expect(
    inviteePage.getByRole("heading", { name: "Accept invitation" }),
  ).toBeVisible();
  await inviteePage.getByRole("button", { name: "Accept invitation" }).click();
  await expect(inviteePage).toHaveURL(/\/app\/dashboard/);
  await inviteeContext.close();

  // The teacher now shows up in the admin's list.
  await page.reload();
  await page.getByLabel("Search by name or email").fill(inviteeEmail);
  const teacherRow = page.getByRole("row", { name: new RegExp(inviteeEmail) });
  await expect(teacherRow).toBeVisible();
  await expect(teacherRow.getByText("Teacher", { exact: true })).toBeVisible();

  // Change role with re-authentication.
  await teacherRow.getByRole("button", { name: "Change role" }).click();
  await page.getByRole("combobox", { name: "New role" }).click();
  await page.getByRole("option", { name: "Accountant" }).click();
  await page.getByLabel("Your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Save role" }).click();
  await expect(page.getByText("Role updated.")).toBeVisible();
  await expect(
    teacherRow.getByText("Accountant", { exact: true }),
  ).toBeVisible();

  // Suspend the member (session revoked server-side).
  await teacherRow.getByRole("button", { name: "Suspend" }).click();
  await page.getByRole("button", { name: "Suspend" }).last().click();
  await expect(page.getByText("Access suspended.")).toBeVisible();
  await expect(teacherRow.getByText("Suspended")).toBeVisible();

  // Blocked self-escalation at the API level: the admin cannot change their
  // own role even with the right password (409 CONFLICT).
  const cookies = await page.context().cookies();
  const csrf =
    cookies.find((cookie) => cookie.name === "sms_csrf")?.value ?? "";
  const listResponse = await page.request.get(
    `${API}/users?search=${encodeURIComponent(adminEmail)}`,
  );
  expect(listResponse.status()).toBe(200);
  const list = (await listResponse.json()) as {
    data: { items: Array<{ membershipId: string }> };
  };
  const membershipId = list.data.items[0]?.membershipId ?? "";
  const escalate = await page.request.patch(
    `${API}/users/${membershipId}/role`,
    {
      headers: { "x-csrf-token": csrf },
      data: { role: "teacher", currentPassword: PASSWORD },
    },
  );
  expect(escalate.status()).toBe(409);
});
