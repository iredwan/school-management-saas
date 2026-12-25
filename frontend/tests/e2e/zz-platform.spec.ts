import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
  type Response,
} from "@playwright/test";
import { expectNoSeriousA11y } from "./axe";
import { useEnglishLocale, waitForCode } from "./helpers";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const API = "http://localhost:4000/api/v1";
const SUPER_PASSWORD = ["e2e", "Platform", "Root", "Passphrase", "1"].join("-");
const ADMIN_PASSWORD = ["e2e", "Users", "Passphrase", "1"].join("-");
const REPO_ROOT = resolve(process.cwd(), "..");

// The whole e2e suite shares one register/login rate-limit budget per IP
// (in-memory throttler, TRUST_PROXY=0 locally). This file runs last (name
// `zz-…`) so the school-admin session created by the users journey is already
// on disk; only when it is missing (standalone run) does it register its own.

interface CsrfResponse {
  data?: { csrfToken?: string };
}

function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = input.replace(/=+$/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = alphabet.indexOf(char);
    if (index < 0) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** RFC 6238 TOTP (SHA-1, 30 s step, 6 digits) — no extra dependency. */
function totpCode(secretBase32: string, at: number = Date.now()): string {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(at / 1000 / 30);
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buffer.writeUInt32BE(counter >>> 0, 4);
  const digest = createHmac("sha1", key).update(buffer).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const binary =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

/** Bootstraps a fresh Super Admin through the admin:create CLI (P3-14). */
function createSuperAdmin(): {
  email: string;
  password: string;
  secret: string;
} {
  const stamp = Date.now();
  const email = `e2e.platform.root.${stamp}@example.test`;
  const output = execFileSync(
    process.execPath,
    [
      resolve(REPO_ROOT, "backend", "dist", "cli", "admin-create.js"),
      "--email",
      email,
      "--name",
      "Platform E2E Root",
    ],
    {
      cwd: REPO_ROOT,
      encoding: "utf8",
      env: { ...process.env, ADMIN_PASSWORD: SUPER_PASSWORD },
    },
  );
  const uri = /otpauth:\/\/\S+/.exec(output)?.[0];
  if (uri === undefined) throw new Error("admin:create printed no otpauth URI");
  const secret = new URL(uri).searchParams.get("secret") ?? "";
  if (secret === "") throw new Error("no secret in the otpauth URI");
  return { email, password: SUPER_PASSWORD, secret };
}

/** Resolves with the POST response whose path ends in `suffix`. */
function waitForPost(page: Page, suffix: string): Promise<Response> {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith(suffix),
  );
}

async function csrfToken(request: APIRequestContext): Promise<string> {
  const response = await request.get(`${API}/auth/csrf`);
  const body = (await response.json()) as CsrfResponse;
  const token = body.data?.csrfToken;
  if (token === undefined) throw new Error("no csrf token");
  return token;
}

async function signedInSid(request: APIRequestContext): Promise<string> {
  const state = await request.storageState();
  const sid = state.cookies.find((cookie) => cookie.name === "sms_sid")?.value;
  if (sid === undefined) throw new Error("no session cookie");
  return sid;
}

/**
 * A normal (non Super Admin) session for the "blocked for others" checks:
 * reuses the school admin written by the users journey, otherwise registers
 * one through the API (the browser context receives the session cookie).
 */
async function schoolAdminSid(
  page: Page,
  request: APIRequestContext,
): Promise<string> {
  const sessionFile = "test-results/e2e-admin-session.json";
  if (existsSync(sessionFile)) {
    const saved = JSON.parse(readFileSync(sessionFile, "utf8")) as {
      sms_sid?: string;
    };
    if (saved.sms_sid !== undefined && saved.sms_sid !== "") {
      const check = await request.get(`${API}/auth/me`, {
        headers: { Cookie: `sms_sid=${saved.sms_sid}` },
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
        ]);
        return saved.sms_sid;
      }
    }
  }
  const credentialsFile = "test-results/e2e-admin.json";
  if (existsSync(credentialsFile)) {
    const admin = JSON.parse(readFileSync(credentialsFile, "utf8")) as {
      email?: string;
      password?: string;
    };
    if (admin.email !== undefined && admin.password !== undefined) {
      const login = await request.post(`${API}/auth/login`, {
        headers: { "X-CSRF-Token": await csrfToken(request) },
        data: { email: admin.email, password: admin.password },
      });
      if (login.ok()) {
        const sid = await signedInSid(request);
        await page.context().addCookies([
          {
            name: "sms_sid",
            value: sid,
            url: BASE_URL,
            httpOnly: true,
            sameSite: "Lax",
          },
        ]);
        return sid;
      }
    }
  }
  const stamp = Date.now();
  const email = `e2e.platform.admin.${stamp}@example.test`;
  const headers = { "X-CSRF-Token": await csrfToken(request) };
  const register = await request.post(`${API}/auth/register`, {
    headers,
    data: {
      name: "Platform E2E Admin",
      email,
      password: ADMIN_PASSWORD,
      schoolName: `Platform E2E School ${stamp}`,
    },
  });
  expect(register.status()).toBe(201);
  const code = await waitForCode(email);
  const verify = await request.post(`${API}/auth/verify-email`, {
    headers,
    data: { email, code },
  });
  expect(verify.status()).toBe(200);
  const sid = await signedInSid(request);
  await page.context().addCookies([
    {
      name: "sms_sid",
      value: sid,
      url: BASE_URL,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  return sid;
}

async function signInAsSuperAdmin(
  page: Page,
  admin: { email: string; password: string; secret: string },
): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(admin.email);
  await page.getByLabel("Password", { exact: true }).fill(admin.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  // The TOTP field appears after the first attempt (D-4 super admin rule).
  const codeField = page.locator("#totpCode");
  await expect(codeField).toBeVisible();
  await codeField.fill(totpCode(admin.secret));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/platform\/schools/);
}

test("platform: Super Admin approves, supports, suspends and archives a school; others are blocked", async ({
  page,
  request,
}) => {
  await useEnglishLocale(page, BASE_URL);
  const root = createSuperAdmin();

  // --- blocked for a normal school admin (UI + API) ------------------------
  const adminSid = await schoolAdminSid(page, request);
  await page.goto("/platform/schools");
  await expect(page).toHaveURL(/\/403/);
  const denied = await request.get(`${API}/platform/schools`, {
    headers: { Cookie: `sms_sid=${adminSid}` },
  });
  expect(denied.status()).toBe(403);

  // --- Super Admin (TOTP) lands on the platform console -------------------
  await signInAsSuperAdmin(page, root);
  await expect(
    page.getByRole("heading", { name: "Schools", exact: true }),
  ).toBeVisible();

  // Pick a pending school (the journeys before this file created several).
  await page.goto("/platform/schools?status=pending");
  const firstRow = page.locator("tbody tr").first();
  await expect(firstRow).toBeVisible();
  await expectNoSeriousA11y(page, "platform-schools");
  const rowText = await firstRow.innerText();
  const schoolName = rowText.split("\n")[0]?.trim() ?? "";
  // School names repeat across e2e runs (every run registers “E2E Test
  // School”), the random slug suffix does not — the row is matched by slug.
  const schoolSlug = rowText.split("\n")[1]?.trim() ?? "";
  expect(schoolName.length).toBeGreaterThan(0);
  expect(schoolSlug.length).toBeGreaterThan(0);

  // Approve (pending → active). The pending filter drops the row afterwards,
  // so the school is looked up again by its unique slug — and the mutation
  // must have completed before that navigation (a reload aborts the request).
  const approveResponse = waitForPost(page, "/approve");
  await firstRow.getByRole("button", { name: "Approve" }).click();
  expect((await approveResponse).ok()).toBe(true);
  await page.goto(`/platform/schools?search=${encodeURIComponent(schoolSlug)}`);
  const row = page.getByRole("row", {
    name: new RegExp(escapeRegExp(schoolSlug)),
  });
  await expect(row.getByText("Active")).toBeVisible();

  // --- support mode: read-only context + banner ---------------------------
  const supportResponse = waitForPost(page, "/support");
  await row.getByRole("button", { name: "Open as support" }).click();
  expect((await supportResponse).ok()).toBe(true);
  await expect(page).toHaveURL(/\/app\/dashboard/);
  const banner = page.getByTestId("support-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("Support mode — actions are logged");
  await expect(banner).toContainText(schoolName);

  // Read access inside the school works (the sidebar shows read-only items).
  await page.goto("/app/users");
  await expect(
    page.getByRole("heading", { name: "Users & invitations", exact: true }),
  ).toBeVisible();

  // Exit support → back to the platform console.
  await banner.getByRole("button", { name: "Exit support" }).click();
  await expect(page).toHaveURL(/\/platform\/schools/);

  // --- suspend (reason required) ------------------------------------------
  await page.getByLabel("Search schools").fill(schoolSlug);
  const suspendedRow = page.getByRole("row", {
    name: new RegExp(escapeRegExp(schoolSlug)),
  });
  await expect(suspendedRow).toBeVisible();
  await suspendedRow.getByRole("button", { name: "Suspend" }).click();
  await page
    .getByRole("dialog")
    .getByLabel("Reason")
    .fill("Platform e2e suspension");
  const suspendResponse = waitForPost(page, "/suspend");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Suspend" })
    .click();
  expect((await suspendResponse).ok()).toBe(true);
  await expect(suspendedRow.getByText("Suspended")).toBeVisible();

  // --- archive ------------------------------------------------------------
  const archiveResponse = waitForPost(page, "/archive");
  await suspendedRow.getByRole("button", { name: "Archive" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Archive" })
    .click();
  expect((await archiveResponse).ok()).toBe(true);
  await expect(suspendedRow.getByText("Archived")).toBeVisible();

  // --- global user search --------------------------------------------------
  await page.getByRole("link", { name: "Users" }).click();
  await expect(page).toHaveURL(/\/platform\/users/);
  await expectNoSeriousA11y(page, "platform-users");
  await page.getByLabel("Search users").fill(root.email);
  await expect(
    page.getByRole("row", {
      name: new RegExp(escapeRegExp(root.email)),
    }),
  ).toBeVisible();

  // --- cross-tenant audit feed -------------------------------------------
  await page.getByRole("link", { name: "Audit log" }).click();
  await expect(page).toHaveURL(/\/platform\/audit-logs/);
  await expectNoSeriousA11y(page, "platform-audit-logs");
  await expect(
    page.getByText("platform.school_approved").first(),
  ).toBeVisible();
  await expect(
    page.getByText("platform.school_suspended").first(),
  ).toBeVisible();
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
