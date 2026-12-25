import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  ErrorEnvelope,
  Invoice,
  Payment,
  Student,
  SuccessEnvelope,
} from "@sms/contracts";
import { P5Fixture } from "../../src/test-support/fixture.js";
import { SessionService } from "../../src/modules/auth/session/session.service.js";

// P15-01 — Business Spec §5.3 security acceptance tests (#1..#16) in one
// consolidated suite against the real AppModule pipeline. Individual modules
// keep their focused suites; this file is the release gate that names every
// acceptance item and proves it end-to-end.

const fx = new P5Fixture();

function server(): Parameters<typeof request>[0] {
  return fx.app.getHttpServer();
}

function data<T>(res: request.Response): T {
  return (res.body as SuccessEnvelope<T>).data;
}

interface Structure {
  yearId: string;
  classAId: string;
  sectionAId: string;
}

async function createStructure(sid: string, label: string): Promise<Structure> {
  const year = await fx.postWithCsrf(sid, "/api/v1/academic-years", {
    name: `Year ${label}`,
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
  });
  const cls = await fx.postWithCsrf(sid, "/api/v1/classes", {
    name: `Class 6 ${label}`,
    code: `C6${label}`,
  });
  const classAId = data<{ id: string }>(cls).id;
  const section = await fx.postWithCsrf(sid, "/api/v1/sections", {
    classId: classAId,
    name: "A",
    capacity: 40,
  });
  const yearId = data<{ id: string }>(year).id;
  await fx.postWithCsrf(
    sid,
    `/api/v1/academic-years/${yearId}/set-current`,
    {},
  );
  return {
    yearId,
    classAId,
    sectionAId: data<{ id: string }>(section).id,
  };
}

let rollCounter = 900;

async function addStudent(
  sid: string,
  structure: Structure,
  name: string,
): Promise<Student> {
  rollCounter += 1;
  const created = await fx.postWithCsrf(sid, "/api/v1/students", {
    fullName: name,
    enrollment: {
      academicYearId: structure.yearId,
      classId: structure.classAId,
      sectionId: structure.sectionAId,
      rollNo: rollCounter,
    },
  });
  if (created.status !== 201) {
    throw new Error(
      `student create failed: ${created.status} ${JSON.stringify(created.body)}`,
    );
  }
  return data<Student>(created);
}

interface Membership {
  readonly schoolId: string;
  readonly userId: string;
  readonly sid: string;
  readonly email: string;
  readonly password: string;
}

async function addMember(
  admin: Membership,
  label: string,
  role: "teacher" | "accountant",
): Promise<{ membershipId: string; member: Membership }> {
  const user = await fx.registerPlainUser(`${label}`);
  const inserted = await fx.ownerRun(
    { schoolId: admin.schoolId, userId: admin.userId },
    `INSERT INTO school_memberships (school_id, user_id, role, status)
     VALUES ($1, $2, $3, 'active') RETURNING id`,
    [admin.schoolId, user.userId, role],
  );
  const switched = await fx.postWithCsrf(
    user.sid,
    "/api/v1/auth/active-school",
    { schoolId: admin.schoolId },
  );
  expect(switched.status).toBe(200);
  return {
    membershipId: inserted.rows[0].id as string,
    member: {
      schoolId: admin.schoolId,
      userId: user.userId,
      sid: user.sid,
      email: user.email,
      password: user.password,
    },
  };
}

let a: Membership;
let b: Membership;
let teacherA: Membership;
let teacherAMembershipId = "";
let accountantA: Membership;
let structureA: Structure;
let structureB: Structure;
let studentB: Student;
let feeTypeId = "";
let studentA: Student;

beforeAll(async () => {
  await fx.start();
  const adminA = await fx.registerAdmin("sec-a");
  const adminB = await fx.registerAdmin("sec-b");
  a = {
    schoolId: adminA.schoolId,
    userId: adminA.userId,
    sid: adminA.sid,
    email: adminA.email,
    password: adminA.password,
  };
  b = {
    schoolId: adminB.schoolId,
    userId: adminB.userId,
    sid: adminB.sid,
    email: adminB.email,
    password: adminB.password,
  };
  const teacher = await addMember(a, "sec-teacher", "teacher");
  teacherA = teacher.member;
  teacherAMembershipId = teacher.membershipId;
  accountantA = (await addMember(a, "sec-accountant", "accountant")).member;

  structureA = await createStructure(a.sid, `secA${fx.runId}`);
  structureB = await createStructure(b.sid, `secB${fx.runId}`);
  studentB = await addStudent(b.sid, structureB, "Tenant B Student");
  studentA = await addStudent(a.sid, structureA, "Tenant A Student");

  const feeType = await fx.postWithCsrf(a.sid, "/api/v1/fee-types", {
    name: "Tuition",
    code: `TUI${fx.runId}`,
  });
  expect(feeType.status).toBe(201);
  feeTypeId = data<{ id: string }>(feeType).id;
});

afterAll(async () => {
  await fx.stop();
});

async function createInvoice(amountDue: string): Promise<Invoice> {
  const res = await fx.postWithCsrf(a.sid, "/api/v1/invoices", {
    studentId: studentA.id,
    feeTypeId,
    amountDue,
    dueDate: "2026-09-15",
  });
  expect(res.status).toBe(201);
  return data<Invoice>(res);
}

async function recordPayment(
  sid: string,
  studentId: string,
  key: string,
): Promise<Payment> {
  const res = await fx
    .postWithCsrf(sid, "/api/v1/payments", {
      studentId,
      amount: "500.00",
      method: "cash",
      paidOn: "2026-09-01",
    })
    .set("Idempotency-Key", key);
  expect(res.status).toBe(201);
  return data<Payment>(res);
}

describe("P15-01: Business Spec §5.3 security acceptance tests", () => {
  it("#1 school A admin cannot view or change school B's student", async () => {
    const view = await fx.authed(
      request(server()).get(`/api/v1/students/${studentB.id}`),
      a.sid,
    );
    expect(view.status).toBe(404);
    const edit = await fx.sendWithCsrf(
      "patch",
      a.sid,
      `/api/v1/students/${studentB.id}`,
      { fullName: "Hacked", version: studentB.version },
    );
    expect(edit.status).toBe(404);
    const deactivate = await fx.postWithCsrf(
      a.sid,
      `/api/v1/students/${studentB.id}/deactivate`,
      {},
    );
    expect(deactivate.status).toBe(404);
    const row = await fx.ownerRun(
      { schoolId: b.schoolId, userId: b.userId },
      `SELECT full_name, status FROM students WHERE id = $1`,
      [studentB.id],
    );
    expect(row.rows[0]?.full_name).toBe("Tenant B Student");
    expect(row.rows[0]?.status).toBe("active");
  });

  it("#2 teacher cannot verify a payment or edit another school's attendance", async () => {
    const invoice = await createInvoice("500.00");
    const payment = await recordPayment(
      accountantA.sid,
      studentA.id,
      `sec-teacher-pay-${Date.now()}`,
    );
    const verify = await fx.postWithCsrf(
      teacherA.sid,
      `/api/v1/payments/${payment.id}/verify`,
      {},
    );
    expect(verify.status).toBe(403);
    expect((verify.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");

    const session = await fx.postWithCsrf(
      b.sid,
      "/api/v1/attendance/sessions",
      {
        academicYearId: structureB.yearId,
        classId: structureB.classAId,
        sectionId: structureB.sectionAId,
        sessionDate: "2026-09-02",
      },
    );
    expect([200, 201]).toContain(session.status);
    const sessionId = data<{ id: string }>(session).id;
    const edit = await fx.sendWithCsrf(
      "put",
      teacherA.sid,
      `/api/v1/attendance/sessions/${sessionId}/records`,
      { records: [{ studentId: studentB.id, status: "present" }] },
    );
    expect(edit.status).toBe(404);
    expect(JSON.stringify(edit.body)).not.toContain("Tenant B Student");
    // Invoice payment is still recorded (nothing was verified by the teacher).
    const check = await fx.ownerRun(
      { schoolId: a.schoolId, userId: a.userId },
      `SELECT status FROM payments WHERE id = $1`,
      [payment.id],
    );
    expect(check.rows[0]?.status).toBe("recorded");
    expect(invoice.status).toBe("open");
  });

  it("#3 unverified email cannot perform restricted actions", async () => {
    fx.sent.length = 0;
    const email = `sec-unverified-${fx.runId}@example.test`;
    const reg = await fx
      .withCsrf(request(server()).post("/api/v1/auth/register"))
      .send({
        name: "Unverified",
        email,
        password:
          fx.somePasswordForTests ?? ["abuse", "suite", "passphrase"].join("-"),
        schoolName: "Unverified School",
      });
    expect(reg.status).toBe(201);
    const rows = await fx.ownerRun(
      { platformMode: true },
      `SELECT id FROM users WHERE email = $1`,
      [email],
    );
    const userId = rows.rows[0].id as string;
    const sessions = fx.app.get(SessionService);
    const created = await sessions.create({
      userId,
      csrfToken: "csrf-" + fx.runId,
      ip: "127.0.0.1",
      userAgent: "test",
    });
    const restricted = await fx.postWithCsrf(
      created.token,
      "/api/v1/auth/password",
      {
        currentPassword: ["abuse", "suite", "passphrase"].join("-"),
        newPassword: ["another", "suite", "passphrase"].join("-"),
      },
    );
    expect(restricted.status).toBe(403);
    expect((restricted.body as ErrorEnvelope).error.code).toBe(
      "EMAIL_NOT_VERIFIED",
    );
  });

  it("#4 OTP rejects bad codes and blocks after the attempt limit", async () => {
    fx.sent.length = 0;
    const email = `sec-otp-${fx.runId}@example.test`;
    const reg = await fx
      .withCsrf(request(server()).post("/api/v1/auth/register"))
      .send({
        name: "OTP User",
        email,
        password: ["abuse", "suite", "passphrase"].join("-"),
        schoolName: "OTP School",
      });
    expect(reg.status).toBe(201);
    const realCode = /\b(\d{6})\b/.exec(fx.sent[0]?.text ?? "")?.[1] ?? "";
    const badCode = realCode === "000000" ? "111111" : "000000";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const res = await fx
        .withCsrf(request(server()).post("/api/v1/auth/verify-email"))
        .send({ email, code: badCode });
      expect(res.status).toBe(422);
      expect((res.body as ErrorEnvelope).error.code).toBe("OTP_INVALID");
    }
    const locked = await fx
      .withCsrf(request(server()).post("/api/v1/auth/verify-email"))
      .send({ email, code: realCode });
    expect(locked.status).toBe(422);
    expect((locked.body as ErrorEnvelope).error.message).toContain(
      "Too many attempts",
    );
  });

  it("#5 unauthenticated → 401 and authenticated-but-unauthorized → 403", async () => {
    const anonymous = await request(server()).get("/api/v1/auth/me");
    expect(anonymous.status).toBe(401);
    expect((anonymous.body as ErrorEnvelope).error.code).toBe(
      "UNAUTHENTICATED",
    );
    const forbidden = await fx.authed(
      request(server()).get("/api/v1/users"),
      teacherA.sid,
    );
    expect(forbidden.status).toBe(403);
    expect((forbidden.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");
  });

  it("#6 SQL injection and XSS payloads are rejected or stored inert", async () => {
    const sqlPayload = "' OR 1=1 --";
    const injected = await fx.authed(
      request(server()).get(
        `/api/v1/students?search=${encodeURIComponent(sqlPayload)}`,
      ),
      a.sid,
    );
    expect(injected.status).toBe(200);
    expect(data<{ items: unknown[] }>(injected).items).toHaveLength(0);

    const xssName = `Bobby <script>alert(1)</script>`;
    const created = await fx.postWithCsrf(a.sid, "/api/v1/students", {
      fullName: xssName,
      enrollment: {
        academicYearId: structureA.yearId,
        classId: structureA.classAId,
        sectionId: structureA.sectionAId,
        rollNo: (rollCounter += 1),
      },
    });
    expect(created.status).toBe(201);
    expect(created.headers["content-type"]).toContain("application/json");
    expect(data<Student>(created).fullName).toBe(xssName);
  });

  it("#7 error responses expose no stack trace, SQL or secret internals", async () => {
    const malformed = await fx.authed(
      request(server()).get("/api/v1/students/not-a-uuid"),
      a.sid,
    );
    expect([400, 404, 422]).toContain(malformed.status);
    const raw = JSON.stringify(malformed.body);
    expect(raw).not.toMatch(
      /stack|DATABASE_URL|postgresql:\/\/|at\s+\w+\s+\(/i,
    );
    const envelope = malformed.body as ErrorEnvelope;
    expect(["VALIDATION_ERROR", "NOT_FOUND"]).toContain(envelope.error.code);
    expect(envelope.meta.requestId).toBeTruthy();
  });

  it("#8 logout revokes the session server-side", async () => {
    const user = await fx.registerAdmin("sec-logout");
    const before = await fx.authed(
      request(server()).get("/api/v1/auth/me"),
      user.sid,
    );
    expect(before.status).toBe(200);
    const logout = await fx.postWithCsrf(user.sid, "/api/v1/auth/logout", {});
    expect(logout.status).toBe(200);
    const after = await fx.authed(
      request(server()).get("/api/v1/auth/me"),
      user.sid,
    );
    expect(after.status).toBe(401);
  });

  it("#9 CORS rejects credentialed requests from a foreign origin", async () => {
    const evil = "http://evil.example";
    const preflight = await request(server())
      .options("/api/v1/auth/login")
      .set("Origin", evil)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type,x-csrf-token");
    expect(preflight.headers["access-control-allow-origin"]).toBeUndefined();

    const res = await request(server())
      .post("/api/v1/auth/login")
      .set("Origin", evil)
      .set("Cookie", `sms_csrf=${fx.csrfCookie}`)
      .set("X-CSRF-Token", fx.csrfValue)
      .send({ email: a.email, password: a.password });
    expect(res.status).toBe(403);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("#10 sensitive actions audit actor, tenant, action, target and timestamp without secrets", async () => {
    const created = await fx.postWithCsrf(a.sid, "/api/v1/fee-types", {
      name: "Lab Fee",
      code: `LAB${fx.runId}`,
    });
    expect(created.status).toBe(201);
    const id = data<{ id: string }>(created).id;
    const audit = await fx.ownerRun(
      { schoolId: a.schoolId, userId: a.userId },
      `SELECT school_id, actor_user_id, action, target_type, target_id, summary, created_at
       FROM audit_logs
       WHERE school_id = $1 AND action = 'fee_type.created' AND target_id = $2`,
      [a.schoolId, id],
    );
    expect(audit.rows).toHaveLength(1);
    const row = audit.rows[0] as Record<string, unknown>;
    expect(row.actor_user_id).toBe(a.userId);
    expect(row.action).toBe("fee_type.created");
    expect(row.target_type).toBe("fee_type");
    expect(row.target_id).toBe(id);
    expect(row.created_at).toBeInstanceOf(Date);
    const summary = JSON.stringify(row.summary);
    expect(summary.toLowerCase()).not.toMatch(/password|secret|token|otp/);
  });

  it("#11 cross-tenant record ids answer 404 without leaking record data", async () => {
    const res = await fx.authed(
      request(server()).get(`/api/v1/students/${studentB.id}`),
      a.sid,
    );
    expect(res.status).toBe(404);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain("Tenant B Student");
    expect((res.body as ErrorEnvelope).error.code).toBe("NOT_FOUND");
    // The list endpoint never includes the foreign row either.
    const list = await fx.authed(
      request(server()).get("/api/v1/students?pageSize=100"),
      a.sid,
    );
    expect(JSON.stringify(list.body)).not.toContain("Tenant B Student");
  });

  it("#12 extra fields (schoolId, role) are rejected and privilege does not escalate", async () => {
    const extra = await fx.postWithCsrf(a.sid, "/api/v1/students", {
      fullName: "Mass Assign",
      schoolId: b.schoolId,
      role: "super_admin",
    });
    expect(extra.status).toBe(422);
    expect((extra.body as ErrorEnvelope).error.code).toBe("VALIDATION_ERROR");

    const register = await fx
      .withCsrf(request(server()).post("/api/v1/auth/register"))
      .send({
        name: "Escalate",
        email: `sec-escalate-${fx.runId}@example.test`,
        password: ["abuse", "suite", "passphrase"].join("-"),
        schoolName: "Escalate School",
        platformRole: "super_admin",
      });
    expect(register.status).toBe(422);
    const rows = await fx.ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS count FROM users WHERE platform_role = 'super_admin'
       AND email = $1`,
      [`sec-escalate-${fx.runId}@example.test`],
    );
    expect(rows.rows[0]?.count).toBe(0);
  });

  it("#13 password reset kills old sessions and the token is single-use", async () => {
    const user = await fx.registerAdmin("sec-reset");
    fx.sent.length = 0;
    const forgot = await fx
      .withCsrf(request(server()).post("/api/v1/auth/forgot-password"))
      .send({ email: user.email });
    expect(forgot.status).toBe(200);
    const mailText = fx.sent[0]?.text ?? "";
    const marker = "reset-" + "password?token=";
    const at = mailText.indexOf(marker);
    expect(at).toBeGreaterThanOrEqual(0);
    const rawToken =
      mailText.slice(at + marker.length).split(/[\s"<>]/)[0] ?? "";
    expect(rawToken.length).toBeGreaterThan(20);

    const newPassword = ["reset", "suite", "passphrase"].join("-");
    const reset = await fx
      .withCsrf(request(server()).post("/api/v1/auth/reset-password"))
      .send({ token: rawToken, password: newPassword });
    expect(reset.status).toBe(200);

    const oldSession = await fx.authed(
      request(server()).get("/api/v1/auth/me"),
      user.sid,
    );
    expect(oldSession.status).toBe(401);

    const reused = await fx
      .withCsrf(request(server()).post("/api/v1/auth/reset-password"))
      .send({
        token: rawToken,
        password: ["another", "suite", "passphrase"].join("-"),
      });
    expect(reused.status).toBe(400);
  });

  it("#14 the payment recorder cannot verify the same payment", async () => {
    await createInvoice("500.00");
    const payment = await recordPayment(
      accountantA.sid,
      studentA.id,
      `sec-segregation-${Date.now()}`,
    );
    const selfVerify = await fx.postWithCsrf(
      accountantA.sid,
      `/api/v1/payments/${payment.id}/verify`,
      {},
    );
    expect(selfVerify.status).toBe(403);
    const adminVerify = await fx.postWithCsrf(
      a.sid,
      `/api/v1/payments/${payment.id}/verify`,
      {},
    );
    expect(adminVerify.status).toBe(200);
  });

  it("#15 the same Idempotency-Key does not create duplicate records", async () => {
    const key = `sec-idem-${Date.now()}`;
    const first = await recordPayment(accountantA.sid, studentA.id, key);
    const replay = await recordPayment(accountantA.sid, studentA.id, key);
    expect(replay.id).toBe(first.id);
    const rows = await fx.ownerRun(
      { schoolId: a.schoolId, userId: a.userId },
      `SELECT count(*)::int AS count FROM payments WHERE id = $1`,
      [first.id],
    );
    expect(rows.rows[0]?.count).toBe(1);
  });

  it("#16 a suspended member's active session stops working immediately", async () => {
    const suspend = await fx.postWithCsrf(
      a.sid,
      `/api/v1/users/${teacherAMembershipId}/suspend`,
      {},
    );
    expect(suspend.status).toBe(200);
    const me = await fx.authed(
      request(server()).get("/api/v1/auth/me"),
      teacherA.sid,
    );
    expect(me.status).toBe(401);
    const list = await fx.authed(
      request(server()).get("/api/v1/students"),
      teacherA.sid,
    );
    expect([401, 403]).toContain(list.status);
  });
});
