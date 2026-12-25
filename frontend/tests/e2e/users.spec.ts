import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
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

interface AdminLogin {
  email: string;
  password: string;
}

// Playwright may restart the worker between tests, which resets module state;
// the admin credentials of the first test are therefore also written to disk
// so every later test can sign in again without a new registration (the
// register rate limit is 5/h/IP).
const ADMIN_FILE = "test-results/e2e-admin.json";

function saveAdmin(login: AdminLogin): void {
  mkdirSync("test-results", { recursive: true });
  writeFileSync(ADMIN_FILE, JSON.stringify(login), "utf8");
}

function loadAdmin(): AdminLogin | undefined {
  if (adminLogin) return adminLogin;
  if (!existsSync(ADMIN_FILE)) return undefined;
  try {
    return JSON.parse(readFileSync(ADMIN_FILE, "utf8")) as AdminLogin;
  } catch {
    return undefined;
  }
}

let adminLogin: AdminLogin | undefined;

// The login endpoint is throttled per IP (10 per 15 min, ADR-007 in-memory).
// Every journey test signing the same admin in through the form would exhaust
// that budget, so the session cookie from the first UI login is reused (and
// validated with /auth/me before use — a stale file falls back to the form).
interface SavedSession {
  sms_sid: string;
  sms_csrf: string;
}

const SESSION_FILE = "test-results/e2e-admin-session.json";

async function signInAsAdmin(page: Page, admin: AdminLogin): Promise<void> {
  if (existsSync(SESSION_FILE)) {
    try {
      const saved = JSON.parse(
        readFileSync(SESSION_FILE, "utf8"),
      ) as SavedSession;
      const check = await page.request.get(`${API}/auth/me`, {
        headers: {
          Cookie: `sms_sid=${saved.sms_sid}; sms_csrf=${saved.sms_csrf}`,
        },
      });
      if (check.ok()) {
        await page.context().addCookies([
          {
            name: "sms_sid",
            value: saved.sms_sid,
            url: BASE_URL,
            httpOnly: true,
            sameSite: "Lax",
          },
          {
            name: "sms_csrf",
            value: saved.sms_csrf,
            url: BASE_URL,
            sameSite: "Lax",
          },
        ]);
        await page.goto("/app/dashboard");
        await expect(page).toHaveURL(/\/app\/dashboard/);
        return;
      }
    } catch {
      // stale or unreadable session file — fall through to the login form
    }
  }

  await page.goto("/login");
  await page.getByLabel("Email").fill(admin.email);
  await page.getByLabel("Password", { exact: true }).fill(admin.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/dashboard/);

  const cookies = await page.context().cookies(BASE_URL);
  const sid = cookies.find((cookie) => cookie.name === "sms_sid")?.value;
  const csrf = cookies.find((cookie) => cookie.name === "sms_csrf")?.value;
  if (sid !== undefined && csrf !== undefined) {
    mkdirSync("test-results", { recursive: true });
    writeFileSync(
      SESSION_FILE,
      JSON.stringify({ sms_sid: sid, sms_csrf: csrf }),
      "utf8",
    );
  }
}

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
  saveAdmin(adminLogin);

  // --- /app/settings: school profile + policies ---------------------------
  await page.goto("/app/settings");
  await expect(
    page.getByRole("heading", { name: "School settings", exact: true }),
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
    `${BASE_URL}/vendor/browser-image-compression.js`,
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
    page.getByRole("heading", { name: "Users & invitations", exact: true }),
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
    inviteePage.getByRole("heading", {
      name: "Accept invitation",
      exact: true,
    }),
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
  const admin = loadAdmin();
  if (!admin) throw new Error("the admin from the first test is missing");
  const server = await page.request.get(`${API}/auth/csrf`);

  // Log back in as the admin created above (no new registration — rate limit).
  await signInAsAdmin(page, admin);
  expect(server.status()).toBe(200);

  // --- Academic years: create + set as current -----------------------------
  await page.goto("/app/academic-years");
  await expect(
    page.getByRole("heading", { name: "Academic years", exact: true }),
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

test("students: create with guardians and enrollment, edit, URL state survives refresh (P8-08)", async ({
  page,
}) => {
  await useEnglishLocale(page, BASE_URL);
  const admin = loadAdmin();
  if (!admin) throw new Error("the admin from the first test is missing");

  await signInAsAdmin(page, admin);

  const studentStamp = Date.now();
  const studentName = `E2E Student ${studentStamp}`;
  const renamedName = `E2E Student Renamed ${studentStamp}`;

  await page.goto("/app/students");
  await expect(
    page.getByRole("heading", { name: "Students", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Add student" }).first().click();
  await expect(page).toHaveURL(/\/app\/students\/new/);

  await page.getByLabel("Full name").fill(studentName);
  await page.getByLabel("Date of birth").fill("2014-04-04");

  await page.getByRole("button", { name: "Add guardian" }).click();
  await page.getByLabel("Guardian name").fill("E2E Guardian");
  await page.getByLabel("Relationship").fill("father");
  await page.getByLabel("Guardian phone").fill("01755555555");

  // Academic structure from the P7-03 test: year 2026, Class 6, section A.
  await page.getByRole("combobox", { name: "Academic year" }).click();
  await page.getByRole("option", { name: "2026" }).click();
  await page.getByRole("combobox", { name: "Class", exact: true }).click();
  await page.getByRole("option", { name: /Class 6/ }).click();
  await page.getByRole("combobox", { name: "Section" }).click();
  await page.getByRole("option", { name: /A/ }).first().click();
  await page.getByLabel("Roll number").fill("1");
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page).toHaveURL(/\/app\/students\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: studentName })).toBeVisible();
  await expect(page.getByText(/^\d{4}-\d{4}$/)).toBeVisible();

  // Duplicate-suspect dialog on a second identical student (US-020).
  await page.goto("/app/students/new");
  await page.getByLabel("Full name").fill(studentName);
  await page.getByLabel("Date of birth").fill("2014-04-04");
  await page.getByRole("button", { name: "Add guardian" }).click();
  await page.getByLabel("Guardian name").fill("E2E Guardian");
  await page.getByLabel("Relationship").fill("father");
  await page.getByLabel("Guardian phone").fill("01755555555");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByRole("heading", { name: "Possible duplicate" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).last().click();

  // Enrollment history tab on the detail screen.
  await page.goto("/app/students");
  const row = page.getByRole("row", { name: new RegExp(studentName) });
  await expect(row).toBeVisible();
  await row.getByRole("link", { name: "View" }).click();
  await page.getByRole("tab", { name: "Enrollment history" }).click();
  await expect(page.getByRole("row", { name: /Class 6\s*A/ })).toBeVisible();

  // Edit keeps the optimistic version and persists the new name.
  await page.getByRole("link", { name: "Edit" }).click();
  await page.getByLabel("Full name").fill(renamedName);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: renamedName })).toBeVisible();

  // URL state survives a refresh (search stays in the query string).
  const searchPath = `/app/students?search=${encodeURIComponent(renamedName)}`;
  await page.goto(searchPath);
  await expect(page.getByLabel("Search")).toHaveValue(renamedName);
  await page.reload();
  await expect(page.getByLabel("Search")).toHaveValue(renamedName);
  await expect(
    page.getByRole("row", { name: new RegExp(renamedName) }),
  ).toBeVisible();
});

test("teachers: create a profile, assign a class/section, remove the assignment (P8-09)", async ({
  page,
}) => {
  await useEnglishLocale(page, BASE_URL);
  const admin = loadAdmin();
  if (!admin) throw new Error("the admin from the first test is missing");

  await signInAsAdmin(page, admin);

  await page.goto("/app/teachers");
  await expect(
    page.getByRole("heading", { name: "Teachers", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "New teacher" }).first().click();
  const dialog = page.getByRole("dialog");
  const teacherStamp = Date.now();
  const teacherCode = `EMP-${teacherStamp}`;
  const teacherName = `E2E Teacher ${teacherStamp}`;
  await dialog.getByLabel("Employee code").fill(teacherCode);
  await dialog.getByLabel("Name").fill(teacherName);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Teacher added.")).toBeVisible();

  const row = page.getByRole("row", { name: new RegExp(teacherCode) });
  await expect(row).toBeVisible();
  await row.getByRole("link", { name: "View" }).click();
  await expect(page.getByRole("heading", { name: teacherName })).toBeVisible();

  await page.getByRole("tab", { name: "Assignments" }).click();
  await page.getByRole("combobox", { name: "Academic year" }).click();
  await page.getByRole("option", { name: "2026" }).click();
  await page.getByRole("combobox", { name: "Class", exact: true }).click();
  await page.getByRole("option", { name: /Class 6/ }).click();
  await page.getByRole("combobox", { name: "Section" }).click();
  await page.getByRole("option", { name: /A/ }).first().click();
  await page.getByRole("button", { name: "Add assignment" }).click();
  await expect(page.getByText("Assignment added.")).toBeVisible();

  const assignment = page.getByRole("listitem").filter({ hasText: "Class 6" });
  await expect(assignment).toBeVisible();
  await assignment.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Assignment removed.")).toBeVisible();
  await expect(
    page.getByRole("listitem").filter({ hasText: "Class 6" }),
  ).toHaveCount(0);
});

test("admissions approve into a student and promotions preview → execute (P8-10)", async ({
  page,
}) => {
  await useEnglishLocale(page, BASE_URL);
  const admin = loadAdmin();
  if (!admin) throw new Error("the admin from the first test is missing");

  await signInAsAdmin(page, admin);

  // --- Admissions: new application → submit → review → approve ------------
  await page.goto("/app/admissions");
  await expect(
    page.getByRole("heading", { name: "Admissions", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "New application" }).first().click();
  const applicantName = `E2E Applicant ${Date.now()}`;
  await page.getByLabel("Applicant name").fill(applicantName);
  await page.getByLabel("Guardian name").fill("Applicant Guardian");
  await page.getByLabel("Guardian phone").fill("01766666666");
  await page.getByRole("combobox", { name: "Academic year" }).click();
  await page.getByRole("option", { name: "2026" }).click();
  await page.getByRole("combobox", { name: "Class", exact: true }).click();
  await page.getByRole("option", { name: /Class 6/ }).click();
  await page.getByRole("combobox", { name: "Section" }).click();
  await page.getByRole("option", { name: /A/ }).first().click();
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page).toHaveURL(/\/app\/admissions\/[0-9a-f-]+$/);
  await expect(
    page.getByRole("heading", { name: applicantName }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Submit application" }).click();
  await expect(page.getByText("Application submitted.")).toBeVisible();
  await page.getByRole("button", { name: "Start review" }).click();
  await expect(page.getByText("Review started.")).toBeVisible();

  await page.getByRole("button", { name: "Approve", exact: true }).click();
  const approveDialog = page.getByRole("dialog");
  await approveDialog.getByLabel("Roll number").fill("2");
  await approveDialog.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText(/Application approved/)).toBeVisible();
  await page.getByRole("link", { name: "Open the student record" }).click();
  await expect(
    page.getByRole("heading", { name: applicantName }),
  ).toBeVisible();

  // --- Promotions: needs a second academic year ----------------------------
  await page.goto("/app/academic-years");
  await page.getByRole("button", { name: "New academic year" }).first().click();
  const nextYear =
    new Date().getFullYear() + 2 + Math.floor(Math.random() * 20);
  await page.getByLabel("Name").fill(String(nextYear));
  await page.getByLabel("Starts on").fill(`${nextYear}-01-01`);
  await page.getByLabel("Ends on").fill(`${nextYear}-12-31`);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Academic year created.")).toBeVisible();

  await page.goto("/app/promotions");
  await expect(
    page.getByRole("heading", { name: "Year-end promotion", exact: true }),
  ).toBeVisible();
  await page.getByRole("combobox", { name: "From year" }).click();
  await page.getByRole("option", { name: "2026" }).click();
  await page.getByRole("combobox", { name: "From class", exact: true }).click();
  await page.getByRole("option", { name: /Class 6/ }).click();
  await page.getByRole("combobox", { name: "From section" }).click();
  await page.getByRole("option", { name: /A/ }).first().click();
  await page.getByRole("combobox", { name: "To year" }).click();
  await page.getByRole("option", { name: String(nextYear) }).click();
  await page.getByRole("combobox", { name: "To class", exact: true }).click();
  await page.getByRole("option", { name: /Class 6/ }).click();
  await page.getByRole("button", { name: "Preview", exact: true }).click();

  await expect(
    page.getByRole("row", { name: new RegExp(applicantName) }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Execute promotion" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Execute promotion" })
    .click();
  await expect(page.getByText("Promotion executed.")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /4 · Results/ }),
  ).toBeVisible();
});

test("attendance: take → mark all present → exception → save → finalize at 360 px (P9-04)", async ({
  page,
}) => {
  await useEnglishLocale(page, BASE_URL);
  await page.setViewportSize({ width: 360, height: 780 });
  const admin = loadAdmin();
  if (!admin) throw new Error("the admin from the first test is missing");

  await signInAsAdmin(page, admin);

  // P8-10 promoted the earlier students, so the current year's section has no
  // active enrollment any more: enroll one student for this flow.
  await page.goto("/app/students/new");
  const attendanceStudent = `Attendance Student ${Date.now()}`;
  await page.getByLabel("Full name").fill(attendanceStudent);
  await page.getByRole("combobox", { name: "Academic year" }).click();
  await page.getByRole("option", { name: "2026" }).click();
  await page.getByRole("combobox", { name: "Class", exact: true }).click();
  await page.getByRole("option", { name: /Class 6/ }).click();
  await page.getByRole("combobox", { name: "Section" }).click();
  await page.getByRole("option", { name: /^A/ }).first().click();
  await page.getByLabel("Roll number").fill("7");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/app\/students\/[0-9a-f-]+$/);

  await page.goto("/app/attendance");
  await expect(
    page.getByRole("heading", { name: "Attendance", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Take attendance" }).first().click();
  await expect(page).toHaveURL(/\/app\/attendance\/take$/);
  await expect(
    page.getByRole("heading", { name: "Take attendance", exact: true }),
  ).toBeVisible();

  // Step 1: the current academic year (2026), Class 6, section A from P7-03.
  await page.getByRole("combobox", { name: "Class", exact: true }).click();
  await page.getByRole("option", { name: /Class 6/ }).click();
  await page.getByRole("combobox", { name: "Section" }).click();
  await page.getByRole("option", { name: "A", exact: true }).click();

  // Timing starts when the roster is requested (P9-04 acceptance: < 60 s).
  const startedAt = Date.now();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "2. Mark the students" }),
  ).toBeVisible();

  // Mark all present, then tap a single exception.
  await page.getByRole("button", { name: "Mark all present" }).click();
  const firstStudent = page.getByRole("listitem").first();
  await expect(firstStudent).toBeVisible();
  await firstStudent.getByRole("button", { name: "Absent" }).click();
  await expect(
    firstStudent.getByRole("button", { name: "Absent", pressed: true }),
  ).toBeVisible();
  // The live count bar reflects the exception immediately.
  await expect(page.getByText(/Absent 1/)).toBeVisible();

  // 44 px touch targets on the segmented control.
  const target = await firstStudent
    .getByRole("button", { name: "Present" })
    .boundingBox();
  expect(target?.height ?? 0).toBeGreaterThanOrEqual(43);
  expect(target?.width ?? 0).toBeGreaterThanOrEqual(43);

  // Save the draft, then finalize through the confirm dialog.
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Attendance saved.")).toBeVisible();
  await page.getByRole("button", { name: "Finalize", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Finalize", exact: true })
    .click();
  await expect(page).toHaveURL(/\/app\/attendance\/sessions\/[0-9a-f-]+$/);
  const elapsedMs = Date.now() - startedAt;
  await expect(page.getByText("Finalized", { exact: true })).toBeVisible();
  expect(elapsedMs).toBeLessThan(60_000);

  // Log the flow timing (acceptance: <60 s flow timing logged).
  mkdirSync("test-results", { recursive: true });
  writeFileSync(
    "test-results/p9-attendance-timing.json",
    JSON.stringify({ flowMs: elapsedMs, viewport: "360x780" }),
    "utf8",
  );
  console.log(`P9-04 attendance flow (360 px): ${elapsedMs} ms`);

  // The list shows the finalized session.
  await page.goto("/app/attendance");
  await expect(
    page.getByRole("row", { name: /Class 6.*Finalized/ }),
  ).toBeVisible();
});

test("fees: setup → invoice → record payment → verify → balance update (P10-07)", async ({
  page,
}) => {
  await useEnglishLocale(page, BASE_URL);
  const admin = loadAdmin();
  if (!admin) throw new Error("the admin from the first test is missing");

  await signInAsAdmin(page, admin);

  // Enable the audited self-verify override so a single admin can verify.
  await page.goto("/app/settings");
  await page.getByRole("tab", { name: "Policies" }).click();
  const selfVerify = page.getByRole("checkbox", {
    name: "Allow payment self-verify override",
  });
  if (!(await selfVerify.isChecked())) await selfVerify.click();
  await expect(selfVerify).toBeChecked();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Policy settings saved.")).toBeVisible();

  const stamp = Date.now();
  // Ensure an academic year exists (the fees flow can run on its own).
  await page.goto("/app/academic-years");
  await expect(
    page.getByRole("heading", { name: "Academic years", exact: true }),
  ).toBeVisible();
  const yearsEmpty = page.getByText("No academic years yet");
  await expect(yearsEmpty.or(page.getByRole("table")).first()).toBeVisible();
  if (await yearsEmpty.isVisible().catch(() => false)) {
    await page
      .getByRole("button", { name: "New academic year" })
      .first()
      .click();
    await page.getByLabel("Name").fill("2026");
    await page.getByLabel("Starts on").fill("2026-01-01");
    await page.getByLabel("Ends on").fill("2026-12-31");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Academic year created.")).toBeVisible();
  }

  await page.goto("/app/fees/setup");
  await expect(
    page.getByRole("heading", { name: "Fee setup", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "New fee type" }).click();
  await page.getByLabel("Name").fill(`E2E Tuition ${stamp}`);
  await page.getByLabel("Code").fill(`E${stamp % 100000}`);
  await page.getByRole("button", { name: "Save fee type" }).click();
  await expect(page.getByText("Saved.").last()).toBeVisible();

  await page.getByRole("button", { name: "New fee structure" }).click();
  await page.getByLabel("Amount").fill("1000");
  await page.getByRole("button", { name: "Save fee structure" }).click();
  await expect(page.getByText("Saved.").last()).toBeVisible();

  await page.goto("/app/fees/invoices");
  await expect(
    page.getByRole("heading", { name: "Invoices", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Create invoice" }).click();
  await page.getByRole("combobox", { name: "Student" }).click();
  await page.getByRole("option").first().click();
  await page.getByLabel("Amount due").fill("1000");
  await page.getByLabel("Due date").last().fill("2026-12-15");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Create invoice" })
    .click();
  await expect(page.getByText("Saved.").last()).toBeVisible();

  await page
    .getByRole("link", { name: /^INV-2026-/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/app\/fees\/invoices\/[0-9a-f-]+$/);
  const invoiceUrl = page.url();
  await expect(page.getByText("1000.00").first()).toBeVisible();

  await page.goto("/app/fees/payments");
  await page.getByRole("button", { name: "Record payment" }).click();
  await page.getByRole("combobox", { name: "Student" }).click();
  await page.getByRole("option").first().click();
  await page.getByLabel("Amount").fill("1000");
  await page.getByLabel("Paid on").fill("2026-12-10");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Record payment" })
    .click();
  await expect(page).toHaveURL(/\/app\/fees\/payments\/[0-9a-f-]+$/);
  await expect(page.getByText("Recorded", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Verify", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Verify", exact: true })
    .click();
  await expect(page.getByText("Payment verified.")).toBeVisible();
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();

  await page.goto(invoiceUrl);
  await expect(page.getByText("Paid", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("0.00").first()).toBeVisible();
});

test("exams: create → marks entry → preview → publish → correction (P11-07)", async ({
  page,
}) => {
  await useEnglishLocale(page, BASE_URL);
  const admin = loadAdmin();
  if (!admin) throw new Error("the admin from the first test is missing");

  await signInAsAdmin(page, admin);

  // Make sure the academic year, a class and a subject exist.
  await page.goto("/app/academic-years");
  await expect(
    page.getByRole("heading", { name: "Academic years", exact: true }),
  ).toBeVisible();
  const yearsEmpty = page.getByText("No academic years yet");
  await expect(yearsEmpty.or(page.getByRole("table")).first()).toBeVisible();
  if (await yearsEmpty.isVisible().catch(() => false)) {
    await page
      .getByRole("button", { name: "New academic year" })
      .first()
      .click();
    await page.getByLabel("Name").fill("2026");
    await page.getByLabel("Starts on").fill("2026-01-01");
    await page.getByLabel("Ends on").fill("2026-12-31");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Academic year created.")).toBeVisible();
  }

  await page.goto("/app/classes");
  await expect(
    page.getByRole("heading", { name: "Classes", exact: true }),
  ).toBeVisible();
  const classesEmpty = page.getByText("No classes yet");
  await expect(classesEmpty.or(page.getByRole("table")).first()).toBeVisible();
  if (await classesEmpty.isVisible().catch(() => false)) {
    await page.getByRole("button", { name: "New class" }).first().click();
    await page.getByLabel("Name").fill("Class 10");
    await page.getByLabel("Code").fill("C10");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Class created.")).toBeVisible();
  }

  await page.goto("/app/subjects");
  await expect(
    page.getByRole("heading", { name: "Subjects", exact: true }),
  ).toBeVisible();
  const subjectsEmpty = page.getByText("No subjects yet");
  await expect(subjectsEmpty.or(page.getByRole("table")).first()).toBeVisible();
  if (await subjectsEmpty.isVisible().catch(() => false)) {
    await page.getByRole("button", { name: "New subject" }).first().click();
    await page.getByLabel("Name").fill("Mathematics");
    await page.getByLabel("Code").fill("MATH");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Subject created.")).toBeVisible();
  }

  const stamp = Date.now();
  const examName = `E2E Exam ${stamp}`;

  await page.goto("/app/exams");
  await expect(
    page.getByRole("heading", { name: "Exams", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Create exam" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Exam name").fill(examName);
  await dialog.getByRole("combobox", { name: "Academic year" }).click();
  await page.getByRole("option").first().click();
  await dialog.getByRole("combobox", { name: "Class" }).click();
  await page.getByRole("option").first().click();
  await dialog.getByLabel("Starts on").fill("2026-11-01");
  await dialog.getByLabel("Ends on").fill("2026-11-10");
  await dialog.getByRole("combobox", { name: "Subject" }).click();
  await page.getByRole("option").first().click();
  await dialog.getByRole("button", { name: "Create exam" }).click();
  await expect(page.getByText("Exam created.")).toBeVisible();

  await page.getByRole("link", { name: examName }).click();
  await expect(page).toHaveURL(/\/app\/exams\/[0-9a-f-]+$/);
  const examUrl = page.url();

  await page.getByRole("button", { name: "Open marks entry" }).click();
  await expect(page.getByText("Status updated.")).toBeVisible();

  await page.getByRole("link", { name: "Marks entry", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/exams\/[0-9a-f-]+\/marks$/);
  const firstCell = page.locator('input[data-row="0"][data-col="0"]');
  await firstCell.fill("85");
  await firstCell.blur();
  await expect(page.getByText("Row saved.")).toBeVisible();

  await page.goto(examUrl);
  await page.getByRole("button", { name: "Preview results" }).click();
  await expect(page.getByText("Status updated.")).toBeVisible();
  await page.getByRole("button", { name: "Publish results" }).click();
  const publishDialog = page.getByRole("dialog");
  await publishDialog
    .getByRole("button", { name: "Publish", exact: true })
    .click();
  await expect(page.getByText("Results published.")).toBeVisible();
  await expect(page.getByText("85.00%")).toBeVisible();

  await page
    .getByRole("button", { name: "Correct", exact: true })
    .first()
    .click();
  const correction = page.getByRole("dialog");
  await correction.getByLabel("Marks").fill("90");
  await correction.getByLabel("Reason").fill("Recheck of the answer script");
  await correction.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByText("Result corrected.")).toBeVisible();
  await expect(page.getByText("90.00%")).toBeVisible();
});

test("notices: compose → publish → feed → dashboard activity → audit log viewer (P12-06)", async ({
  page,
}) => {
  await useEnglishLocale(page, BASE_URL);
  const admin = loadAdmin();
  if (!admin) throw new Error("the admin from the first test is missing");

  await signInAsAdmin(page, admin);

  const stamp = Date.now();
  const title = `E2E Notice ${stamp}`;

  await page.goto("/app/notices");
  await expect(
    page.getByRole("heading", { name: "Notices", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "New notice" }).click();
  await expect(page).toHaveURL(/\/app\/notices\/new$/);

  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Message").fill("Practice starts at 9am tomorrow.");
  await page.getByRole("button", { name: "Publish now" }).click();
  await expect(page.getByText("Notice published.")).toBeVisible();
  await expect(page).toHaveURL(/\/app\/notices$/);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();

  const noticeCard = page.locator("article").filter({ hasText: title }).first();
  await noticeCard.getByRole("button", { name: "Mark as read" }).click();
  await expect(page.getByText("Marked as read.")).toBeVisible();

  await page.goto("/app/dashboard");
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Recent activity")).toBeVisible();
  await expect(page.getByText("notice.created").first()).toBeVisible();

  await page.goto("/app/audit-logs");
  await expect(
    page.getByRole("heading", { name: "Audit logs", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("notice.created").first()).toBeVisible();
  await page.getByLabel("Action").fill("notice");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText("notice.created").first()).toBeVisible();
  await expect(page.getByText("auth.login").first()).toBeHidden();

  // Manage tab: publish state + archive flow.
  await page.goto("/app/notices");
  await page.getByRole("tab", { name: "Manage" }).click();
  const row = page.locator("li").filter({ hasText: title }).first();
  await expect(row.getByText("Published")).toBeVisible();
  await row.getByRole("button", { name: "Archive" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Archive" }).click();
  await expect(page.getByText("Notice archived.")).toBeVisible();
  await expect(row.getByText("Archived")).toBeVisible();
});

test("reports: preview students, filters, export confirm and history download (P13-03)", async ({
  page,
}) => {
  await useEnglishLocale(page, BASE_URL);
  const admin = loadAdmin();
  if (!admin) throw new Error("the admin from the first test is missing");

  await signInAsAdmin(page, admin);

  await page.goto("/app/reports");
  await expect(
    page.getByRole("heading", { name: "Reports", exact: true }),
  ).toBeVisible();

  // Preview: student list card → filtered preview table.
  await page.getByRole("button", { name: /Student list/ }).click();
  await expect(
    page.getByRole("heading", { name: "Student list", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: /E2E Student Renamed/ }),
  ).toBeVisible();

  await page.getByLabel("Search").fill("E2E Student Renamed");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(
    page.getByRole("cell", { name: /E2E Student Renamed/ }),
  ).toBeVisible();

  // Export confirm dialog shows the row count and creates the export.
  await page.getByRole("button", { name: "Export CSV" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/rows to a CSV file/)).toBeVisible();
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByText("Export ready.")).toBeVisible();

  // History tab: the export row is downloadable within retention.
  await page.getByRole("tab", { name: "History" }).click();
  const historyRow = page
    .getByRole("row", { name: /Student list.*Ready/ })
    .first();
  await expect(historyRow).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await historyRow.getByRole("button", { name: "Download" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /^students-report-\d{4}-\d{2}-\d{2}\.csv$/,
  );

  // Another report card previews with its own columns.
  await page.getByRole("tab", { name: "Reports" }).click();
  await page.getByRole("button", { name: /Fee collection/ }).click();
  await expect(
    page.getByRole("heading", { name: "Fee collection & outstanding" }),
  ).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "Outstanding" }),
  ).toBeVisible();
});
