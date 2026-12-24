import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ErrorEnvelope, SuccessEnvelope } from "@sms/contracts";
import type { SchoolProfile, SchoolSettings } from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P5-01 integration: GET/PATCH /schools/current and /schools/current/settings
// through the full AppModule pipeline (RLS as sms_app): tenant context from
// the session, permission keys, optimistic version conflicts, audit events.

const fx = new P5Fixture();

beforeAll(async () => {
  await fx.start();
});

afterAll(async () => {
  await fx.stop();
});

function server(): Parameters<typeof request>[0] {
  return fx.app.getHttpServer();
}

describe("P5-01: GET/PATCH /schools/current", () => {
  it("returns the session's school and updates it with optimistic version", async () => {
    const admin = await fx.registerAdmin("school-get");

    const initial = await fx.authed(
      request(server()).get("/api/v1/schools/current"),
      admin.sid,
    );
    expect(initial.status).toBe(200);
    const school = (initial.body as SuccessEnvelope<SchoolProfile>).data;
    expect(school.id).toBe(admin.schoolId);
    expect(school.status).toBe("pending");
    expect(school.version).toBe(1);
    expect(school.timezone).toBe("Asia/Dhaka");
    expect(school.currency).toBe("BDT");

    const updated = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      "/api/v1/schools/current",
      {
        name: "Updated P5 School",
        timezone: "Asia/Kolkata",
        locale: "en",
        currency: "USD",
        version: 1,
      },
    );
    expect(updated.status).toBe(200);
    const after = (updated.body as SuccessEnvelope<SchoolProfile>).data;
    expect(after.name).toBe("Updated P5 School");
    expect(after.timezone).toBe("Asia/Kolkata");
    expect(after.locale).toBe("en");
    expect(after.currency).toBe("USD");
    expect(after.version).toBe(2);

    // Stale version → 409 CONFLICT and no change.
    const stale = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      "/api/v1/schools/current",
      { name: "Stale Name", version: 1 },
    );
    expect(stale.status).toBe(409);
    expect((stale.body as ErrorEnvelope).error.code).toBe("CONFLICT");

    // Audit rows for the accepted update only.
    const audit = await fx.ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM audit_logs
       WHERE action = 'school.updated' AND school_id = $1`,
      [admin.schoolId],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it("rejects invalid input and privilege-escalating keys (strict schema)", async () => {
    const admin = await fx.registerAdmin("school-invalid");

    const badTz = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      "/api/v1/schools/current",
      { timezone: "Mars/Olympus", version: 1 },
    );
    expect(badTz.status).toBe(422);
    expect((badTz.body as ErrorEnvelope).error.code).toBe("VALIDATION_ERROR");

    const statusKey = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      "/api/v1/schools/current",
      { status: "active", version: 1 },
    );
    expect(statusKey.status).toBe(422);

    const slugKey = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      "/api/v1/schools/current",
      { slug: "hijacked", version: 1 },
    );
    expect(slugKey.status).toBe(422);

    const empty = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      "/api/v1/schools/current",
      { version: 1 },
    );
    expect(empty.status).toBe(422);
  });

  it("requires users.manage for mutations but lets any member read the profile", async () => {
    const admin = await fx.registerAdmin("school-perm");
    const teacher = await fx.registerPlainUser("school-teacher");
    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: teacher.userId },
      `INSERT INTO school_memberships (school_id, user_id, role)
       VALUES ($1, $2, 'teacher')`,
      [admin.schoolId, teacher.userId],
    );
    const teacherSid = await fx.loginAs(teacher.email, teacher.password);
    // The teacher's session has no active school until it is selected.
    const switched = await fx.postWithCsrf(
      teacherSid,
      "/api/v1/auth/active-school",
      { schoolId: admin.schoolId },
    );
    expect(switched.status).toBe(200);

    const read = await fx.authed(
      request(server()).get("/api/v1/schools/current"),
      teacherSid,
    );
    expect(read.status).toBe(200);

    const patch = await fx.sendWithCsrf(
      "patch",
      teacherSid,
      "/api/v1/schools/current",
      { name: "Teacher Renamed", version: 1 },
    );
    expect(patch.status).toBe(403);
    expect((patch.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");

    const settings = await fx.authed(
      request(server()).get("/api/v1/schools/current/settings"),
      teacherSid,
    );
    expect(settings.status).toBe(403);
  });
});

describe("P5-01: GET/PATCH /schools/current/settings", () => {
  it("reads and updates settings with optimistic version and audit", async () => {
    const admin = await fx.registerAdmin("settings");

    const initial = await fx.authed(
      request(server()).get("/api/v1/schools/current/settings"),
      admin.sid,
    );
    expect(initial.status).toBe(200);
    const settings = (initial.body as SuccessEnvelope<SchoolSettings>).data;
    expect(settings).toEqual({
      attendanceEditWindowHours: 24,
      allowPaymentSelfVerify: false,
      studentCodeFormat: "YYYY-NNNN",
      cancelledSessionsCountInPercentage: false,
      storageQuotaBytes: "5368709120",
      version: 1,
    });

    const updated = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      "/api/v1/schools/current/settings",
      {
        attendanceEditWindowHours: 48,
        allowPaymentSelfVerify: true,
        studentCodeFormat: "YYYY-#####",
        cancelledSessionsCountInPercentage: true,
        version: 1,
      },
    );
    expect(updated.status).toBe(200);
    const after = (updated.body as SuccessEnvelope<SchoolSettings>).data;
    expect(after.attendanceEditWindowHours).toBe(48);
    expect(after.allowPaymentSelfVerify).toBe(true);
    expect(after.studentCodeFormat).toBe("YYYY-#####");
    expect(after.version).toBe(2);

    const stale = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      "/api/v1/schools/current/settings",
      { attendanceEditWindowHours: 12, version: 1 },
    );
    expect(stale.status).toBe(409);
    expect((stale.body as ErrorEnvelope).error.code).toBe("CONFLICT");

    const outOfRange = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      "/api/v1/schools/current/settings",
      { attendanceEditWindowHours: 721, version: 2 },
    );
    expect(outOfRange.status).toBe(422);

    const unknownKey = await fx.sendWithCsrf(
      "patch",
      admin.sid,
      "/api/v1/schools/current/settings",
      { storageQuotaBytes: "1", version: 2 },
    );
    expect(unknownKey.status).toBe(422);

    const audit = await fx.ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM audit_logs
       WHERE action = 'school.settings_updated' AND school_id = $1`,
      [admin.schoolId],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it("is tenant-isolated: updating one school never touches another", async () => {
    const a = await fx.registerAdmin("settings-a");
    const b = await fx.registerAdmin("settings-b");

    const res = await fx.sendWithCsrf(
      "patch",
      a.sid,
      "/api/v1/schools/current/settings",
      { allowPaymentSelfVerify: true, version: 1 },
    );
    expect(res.status).toBe(200);

    const bSettings = await fx.authed(
      request(server()).get("/api/v1/schools/current/settings"),
      b.sid,
    );
    expect(
      (bSettings.body as SuccessEnvelope<SchoolSettings>).data
        .allowPaymentSelfVerify,
    ).toBe(false);
    expect(
      (bSettings.body as SuccessEnvelope<SchoolSettings>).data.version,
    ).toBe(1);

    // Version numbers are per school: b can still update with its own version.
    const bUpdate = await fx.sendWithCsrf(
      "patch",
      b.sid,
      "/api/v1/schools/current/settings",
      { attendanceEditWindowHours: 12, version: 1 },
    );
    expect(bUpdate.status).toBe(200);
  });
});
