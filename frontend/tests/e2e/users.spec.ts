import { expect, test } from "@playwright/test";
import {
  registerAndVerify,
  useEnglishLocale,
  waitForMailMatching,
} from "./helpers";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const API = "http://localhost:4000/api/v1";
const PASSWORD = ["e2e", "Users", "Passphrase", "1"].join("-");

// NOTE: the e2e run shares one backend process and the register rate limit
// is 5/hour per IP (in-memory, ADR-007). The other spec files use 3
// registrations, so this file may only use 2: one admin and one invited
// teacher. Settings, users and the academic structure therefore share the
// same admin (the second test signs that admin in again — no registration).

let adminLogin: { email: string; password: string } | undefined;

test("settings and users: profile/policies, invite → accept, role change, suspend, blocked self-escalation", async ({
  page,
  browser,
}) => {
  await useEnglishLocale(page, BASE_URL);

  // P6-07 follow-up: prove the compression worker runs from our self-hosted
  // script (no CDN request) and never falls back to the main thread.
  const externalRequests: string[] = [];
  const vendorRequests: string[] = [];
  const cspViolations: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (!url.startsWith("http://") && !url.startsWith("https://")) return;
    // blob:/data: URLs are same-origin resources created by the page.
    if (url.endsWith("/vendor/browser-image-compression.js")) {
      vendorRequests.push(url);
    }
    const host = new URL(url).hostname;
    if (host !== "localhost" && host !== "127.0.0.1") {
      externalRequests.push(url);
    }
  });
  page.on("console", (message) => {
    if (/content security policy|refused to/i.test(message.text())) {
      cspViolations.push(message.text());
    }
  });
  await page.addInitScript(() => {
    const tracked = window as unknown as {
      __smsWorkerUrls: string[];
      __smsWorkerEvents: Array<Record<string, unknown>>;
      Worker: typeof Worker;
    };
    tracked.__smsWorkerUrls = [];
    tracked.__smsWorkerEvents = [];
    const NativeWorker = tracked.Worker;
    const TrackedWorker = function (
      this: unknown,
      url: string | URL,
      options?: WorkerOptions,
    ): Worker {
      tracked.__smsWorkerUrls.push(String(url));
      const worker = new NativeWorker(url, options);
      worker.addEventListener("message", (event: MessageEvent) => {
        const data = event.data as Record<string, unknown> | null;
        if (data === null || typeof data !== "object") return;
        if ("progress" in data) {
          tracked.__smsWorkerEvents.push({ type: "progress" });
        } else if ("file" in data && data.file !== undefined) {
          tracked.__smsWorkerEvents.push({ type: "file" });
        } else if ("error" in data) {
          tracked.__smsWorkerEvents.push({ type: "error" });
        }
      });
      return worker;
    };
    TrackedWorker.prototype = NativeWorker.prototype;
    tracked.Worker = TrackedWorker as unknown as typeof Worker;
  });

  const stamp = Date.now();
  const adminEmail = `e2e.users.admin.${stamp}@example.test`;
  const inviteeEmail = `e2e.users.invitee.${stamp}@example.test`;

  await registerAndVerify(page, {
    email: adminEmail,
    password: PASSWORD,
    name: "Users Admin",
    schoolName: `Users School ${stamp}`,
  });
  adminLogin = { email: adminEmail, password: PASSWORD };

  // --- /app/settings: school profile + policies ---------------------------
  await page.goto("/app/settings");
  await expect(
    page.getByRole("heading", { name: "School settings" }),
  ).toBeVisible();

  const renamed = `Renamed School ${stamp}`;
  await page.getByLabel("School name").fill(renamed);
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByText("School profile saved.")).toBeVisible();
  // The topbar reads the name from GET /auth/me, invalidated after the save.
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

  // --- P6-07: FileDropzone upload through the Storage tab -----------------
  await page.getByRole("tab", { name: "Storage" }).click();
  const dropzone = page.getByTestId("file-dropzone");
  await expect(dropzone).toHaveAttribute("data-state", "idle");
  // 1x1 PNG — the server runs the sharp pipeline and answers ready.
  await page.getByTestId("file-dropzone-input").setInputFiles({
    name: "e2e-doc.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  await expect(dropzone).toHaveAttribute("data-state", "ready");
  await expect(dropzone.getByText("e2e-doc.png")).toBeVisible();

  // The compression ran in a blob: worker that imported our same-origin
  // vendor script (it posted the compressed file back, no error message).
  const workerInfo = await page.evaluate(() => {
    const tracked = window as unknown as {
      __smsWorkerUrls: string[];
      __smsWorkerEvents: Array<{ type: string }>;
    };
    return {
      urls: tracked.__smsWorkerUrls,
      events: tracked.__smsWorkerEvents.map((event) => event.type),
    };
  });
  expect(workerInfo.urls).toHaveLength(1);
  expect(workerInfo.urls[0]).toMatch(/^blob:/);
  expect(workerInfo.events).toContain("file");
  expect(workerInfo.events).not.toContain("error");
  expect(vendorRequests).toContain(
    "http://localhost:3000/vendor/browser-image-compression.js",
  );
  expect(cspViolations).toEqual([]);
  expect(externalRequests).toEqual([]);

  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Remove this file?")).toBeVisible();
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(dropzone).toHaveAttribute("data-state", "idle");

  // --- /app/users: invite, accept, role change, suspend --------------------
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
  const inviteDialog = page.getByRole("dialog");
  await inviteDialog.getByRole("textbox", { name: "Email" }).fill(inviteeEmail);
  await inviteDialog.getByRole("button", { name: "Send invitation" }).click();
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
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Suspend" })
    .click();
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

test("academic structure: create → deactivate, delete hidden when referenced (P7-03)", async ({
  page,
}) => {
  await useEnglishLocale(page, BASE_URL);
  if (!adminLogin) throw new Error("the admin from the first test is missing");
  const server = await page.request.get(`${API}/auth/csrf`);

  // Log back in as the admin created above (no new registration — rate limit).
  await page.goto("/login");
  await page.getByLabel("Email").fill(adminLogin.email);
  await page.getByLabel("Password", { exact: true }).fill(adminLogin.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);
  expect(server.status()).toBe(200);

  // --- Academic years: create + set as current -----------------------------
  await page.goto("/app/academic-years");
  await expect(
    page.getByRole("heading", { name: "Academic years" }),
  ).toBeVisible();
  // The header action and the empty-state CTA are the same button twice.
  await page.getByRole("button", { name: "New academic year" }).first().click();
  await page.getByLabel("Name").fill("2026");
  await page.getByLabel("Starts on").fill("2026-01-01");
  await page.getByLabel("Ends on").fill("2026-12-31");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Academic year created.")).toBeVisible();

  const yearRow = page.getByRole("row", { name: /2026/ });
  await yearRow.getByRole("button", { name: "Set as current" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Set as current" })
    .click();
  await expect(page.getByText("Current academic year updated.")).toBeVisible();
  await expect(yearRow.getByText("Current")).toBeVisible();
  // The current year cannot be deleted: no Delete button, an explained hint.
  await expect(yearRow.getByRole("button", { name: "Delete" })).toHaveCount(0);
  await expect(
    yearRow.getByRole("img", {
      name: /The current academic year can't be deleted/,
    }),
  ).toBeVisible();

  // --- Classes: create, then deactivate ------------------------------------
  await page.goto("/app/classes");
  // The header action and the empty-state CTA are the same button twice.
  await page.getByRole("button", { name: "New class" }).first().click();
  await page.getByLabel("Name").fill("Class 6");
  await page.getByLabel("Code").fill("C6");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Class created.")).toBeVisible();

  const classRow = page.getByRole("row", { name: /Class 6/ });
  // Unreferenced → Delete is available.
  await expect(classRow.getByRole("button", { name: "Delete" })).toBeVisible();

  // --- Sections: create inside the new class (makes the class referenced) ---
  await page.goto("/app/sections");
  // The header action and the empty-state CTA are the same button twice.
  await page.getByRole("button", { name: "New section" }).first().click();
  await page.getByRole("combobox", { name: "Class" }).click();
  await page.getByRole("option", { name: /Class 6/ }).click();
  await page.getByLabel("Name").fill("A");
  await page.getByLabel("Capacity").fill("40");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Section created.")).toBeVisible();
  await expect(page.getByRole("row", { name: /Class 6\s*A/ })).toBeVisible();

  // --- Back to classes: Delete is gone (referenced) and Deactivate works ----
  await page.goto("/app/classes");
  const referencedClass = page.getByRole("row", { name: /Class 6/ });
  await expect(
    referencedClass.getByRole("button", { name: "Delete" }),
  ).toHaveCount(0);
  await expect(
    referencedClass.getByRole("img", { name: /deactivate instead/ }),
  ).toBeVisible();

  await referencedClass
    .getByRole("button", { name: "Deactivate", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Deactivate", exact: true })
    .click();
  await expect(page.getByText("Class deactivated.")).toBeVisible();
  await expect(referencedClass.getByText("Inactive")).toBeVisible();

  // --- Subjects: create + assign to the class (referenced → delete hidden) --
  await page.goto("/app/subjects");
  // The header action and the empty-state CTA are the same button twice.
  await page.getByRole("button", { name: "New subject" }).first().click();
  await page.getByLabel("Name").fill("Mathematics");
  await page.getByLabel("Code").fill("MATH");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Subject created.")).toBeVisible();

  await page.goto("/app/classes");
  await page
    .getByRole("row", { name: /Class 6/ })
    .getByRole("button", { name: "Subjects" })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("listitem")
    .filter({ hasText: "Mathematics" })
    .getByRole("button", { name: "Assign" })
    .click();
  await expect(
    dialog
      .getByRole("listitem")
      .filter({ hasText: "Mathematics" })
      .getByRole("button", { name: "Remove" }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).last().click();

  await page.goto("/app/subjects");
  const subjectRow = page.getByRole("row", { name: /Mathematics/ });
  await expect(subjectRow.getByRole("button", { name: "Delete" })).toHaveCount(
    0,
  );
  await expect(
    subjectRow.getByRole("img", { name: /deactivate instead/ }),
  ).toBeVisible();
});
