import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11y } from "./axe";
import { useEnglishLocale } from "./helpers";

// P15-03: accessibility sweep over every application screen (WCAG 2.2 AA,
// axe-core). Runs last in the alphabetical Playwright order, after the
// critical-journey specs created the admin session, data and exports it
// reuses — no extra registration/login budget is consumed.

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const API = "http://localhost:4000/api/v1";
const SESSION_FILE = "test-results/e2e-admin-session.json";

interface SavedSession {
  sms_sid: string;
  sms_csrf: string;
}

function loadSession(): SavedSession | undefined {
  if (!existsSync(SESSION_FILE)) return undefined;
  try {
    return JSON.parse(readFileSync(SESSION_FILE, "utf8")) as SavedSession;
  } catch {
    return undefined;
  }
}

async function apiGet<T>(
  page: Page,
  session: SavedSession,
  path: string,
): Promise<T | undefined> {
  const res = await page.request.get(`${API}${path}`, {
    headers: {
      Cookie: `sms_sid=${session.sms_sid}; sms_csrf=${session.sms_csrf}`,
    },
  });
  if (!res.ok()) return undefined;
  const body = (await res.json()) as { data?: T };
  return body.data;
}

async function visit(
  page: Page,
  session: SavedSession,
  path: string,
  label: string,
): Promise<void> {
  await page.context().addCookies([
    {
      name: "sms_sid",
      value: session.sms_sid,
      url: BASE_URL,
      httpOnly: true,
      sameSite: "Lax",
    },
    {
      name: "sms_csrf",
      value: session.sms_csrf,
      url: BASE_URL,
      sameSite: "Lax",
    },
  ]);
  await page.goto(path);
  await expect(page).not.toHaveURL(/\/login/);
  await expectNoSeriousA11y(page, label);
}

test("a11y: public auth screens have no serious/critical violations", async ({
  page,
}) => {
  await useEnglishLocale(page, BASE_URL);
  for (const [path, label] of [
    ["/login", "login"],
    ["/register", "register"],
    ["/forgot-password", "forgot-password"],
    ["/auth/error?code=access_denied", "auth-error"],
  ] as const) {
    await page.goto(path);
    await expectNoSeriousA11y(page, label);
  }
});

test("a11y: every application screen has no serious/critical violations", async ({
  page,
}) => {
  const session = loadSession();
  test.skip(
    session === undefined,
    "run the full e2e suite so the shared admin session exists",
  );
  if (session === undefined) return;
  await useEnglishLocale(page, BASE_URL);

  const students = await apiGet<{ items: { id: string }[] }>(
    page,
    session,
    "/students?pageSize=10",
  );
  const teachers = await apiGet<{ items: { id: string }[] }>(
    page,
    session,
    "/teachers?pageSize=10",
  );
  const invoices = await apiGet<{ items: { id: string }[] }>(
    page,
    session,
    "/invoices?pageSize=10",
  );
  const payments = await apiGet<{ items: { id: string }[] }>(
    page,
    session,
    "/payments?pageSize=10",
  );
  const exams = await apiGet<{ items: { id: string }[] }>(
    page,
    session,
    "/exams?pageSize=10",
  );
  const sessions = await apiGet<{ items: { id: string }[] }>(
    page,
    session,
    "/attendance/sessions?pageSize=10",
  );

  const routes: Array<[string, string]> = [
    ["/app/dashboard", "dashboard"],
    ["/app/students", "students"],
    ["/app/students/new", "students-new"],
    ["/app/teachers", "teachers"],
    ["/app/admissions", "admissions"],
    ["/app/admissions/new", "admissions-new"],
    ["/app/promotions", "promotions"],
    ["/app/academic-years", "academic-years"],
    ["/app/classes", "classes"],
    ["/app/sections", "sections"],
    ["/app/subjects", "subjects"],
    ["/app/attendance", "attendance"],
    ["/app/attendance/take", "attendance-take"],
    ["/app/fees/setup", "fees-setup"],
    ["/app/fees/invoices", "fees-invoices"],
    ["/app/fees/payments", "fees-payments"],
    ["/app/exams", "exams"],
    ["/app/results", "results"],
    ["/app/notices", "notices"],
    ["/app/notices/new", "notices-new"],
    ["/app/reports", "reports"],
    ["/app/users", "users"],
    ["/app/audit-logs", "audit-logs"],
    ["/app/settings", "settings"],
    ["/app/profile", "profile"],
  ];
  const studentId = students?.items[0]?.id;
  if (studentId !== undefined) {
    routes.push([`/app/students/${studentId}`, "student-detail"]);
    routes.push([`/app/students/${studentId}/edit`, "student-edit"]);
  }
  const teacherId = teachers?.items[0]?.id;
  if (teacherId !== undefined) {
    routes.push([`/app/teachers/${teacherId}`, "teacher-detail"]);
  }
  const invoiceId = invoices?.items[0]?.id;
  if (invoiceId !== undefined) {
    routes.push([`/app/fees/invoices/${invoiceId}`, "invoice-detail"]);
  }
  const paymentId = payments?.items[0]?.id;
  if (paymentId !== undefined) {
    routes.push([`/app/fees/payments/${paymentId}`, "payment-detail"]);
  }
  const examId = exams?.items[0]?.id;
  if (examId !== undefined) {
    routes.push([`/app/exams/${examId}`, "exam-detail"]);
    routes.push([`/app/exams/${examId}/marks`, "exam-marks"]);
  }
  const sessionId = sessions?.items[0]?.id;
  if (sessionId !== undefined) {
    routes.push([
      `/app/attendance/sessions/${sessionId}`,
      "attendance-session",
    ]);
  }

  for (const [path, label] of routes) {
    await visit(page, session, path, label);
  }
});
