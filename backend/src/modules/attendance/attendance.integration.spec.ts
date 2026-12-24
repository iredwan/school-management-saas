import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  AttendanceSessionDetail,
  AttendanceSessionList,
  AttendanceSummary,
  ErrorEnvelope,
  Student,
  SuccessEnvelope,
  Teacher,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P9-02/P9-03 integration: attendance sessions, bulk record upsert, finalize,
// reopen, the D-5 edit-window rules, the teacher assignment scope, the audit
// trail after finalize and the server-side summary (cancelled-session policy).

const fx = new P5Fixture();

function server(): Parameters<typeof request>[0] {
  return fx.app.getHttpServer();
}

beforeAll(async () => {
  await fx.start();
});

afterAll(async () => {
  await fx.stop();
});

interface Structure {
  yearId: string;
  classAId: string;
  classBId: string;
  sectionAId: string;
  sectionBId: string;
  subjectId: string;
}

async function createStructure(sid: string, label: string): Promise<Structure> {
  const year = await fx.postWithCsrf(sid, "/api/v1/academic-years", {
    name: `Year ${label}`,
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
  });
  const classA = await fx.postWithCsrf(sid, "/api/v1/classes", {
    name: `Class 6 ${label}`,
    code: `C6${label}`,
  });
  const classB = await fx.postWithCsrf(sid, "/api/v1/classes", {
    name: `Class 7 ${label}`,
    code: `C7${label}`,
  });
  const classAId = (classA.body as SuccessEnvelope<{ id: string }>).data.id;
  const classBId = (classB.body as SuccessEnvelope<{ id: string }>).data.id;
  const sectionA = await fx.postWithCsrf(sid, "/api/v1/sections", {
    classId: classAId,
    name: "A",
    capacity: 40,
  });
  const sectionB = await fx.postWithCsrf(sid, "/api/v1/sections", {
    classId: classBId,
    name: "B",
    capacity: 40,
  });
  const subject = await fx.postWithCsrf(sid, "/api/v1/subjects", {
    name: `Mathematics ${label}`,
    code: `M${label}`,
  });
  const yearId = (year.body as SuccessEnvelope<{ id: string }>).data.id;
  await fx.postWithCsrf(sid, `/api/v1/academic-years/${yearId}/set-current`, {});
  return {
    yearId,
    classAId,
    classBId,
    sectionAId: (sectionA.body as SuccessEnvelope<{ id: string }>).data.id,
    sectionBId: (sectionB.body as SuccessEnvelope<{ id: string }>).data.id,
    subjectId: (subject.body as SuccessEnvelope<{ id: string }>).data.id,
  };
}

let rollCounter = 100;

async function addStudent(
  sid: string,
  structure: Structure,
  name: string,
  section: "A" | "B",
): Promise<string> {
  rollCounter += 1;
  const created = await fx.postWithCsrf(sid, "/api/v1/students", {
    fullName: name,
    enrollment: {
      academicYearId: structure.yearId,
      classId: section === "A" ? structure.classAId : structure.classBId,
      sectionId: section === "A" ? structure.sectionAId : structure.sectionBId,
      rollNo: rollCounter,
    },
  });
  if (created.status !== 201) {
    throw new Error(
      `student create failed: ${created.status} ${JSON.stringify(created.body)}`,
    );
  }
  return (created.body as SuccessEnvelope<Student>).data.id;
}

async function openSession(
  sid: string,
  body: Record<string, unknown>,
): Promise<request.Response> {
  return fx.postWithCsrf(sid, "/api/v1/attendance/sessions", body);
}

describe("P9-02: attendance sessions API", () => {
  it("creates or opens the same session slot and lists/filters it", async () => {
    const admin = await fx.registerAdmin("att-1");
    const structure = await createStructure(admin.sid, `A${fx.runId}`);
    const studentA = await addStudent(admin.sid, structure, "Att Student A1", "A");
    await addStudent(admin.sid, structure, "Att Student A2", "A");

    const slot = {
      classId: structure.classAId,
      sectionId: structure.sectionAId,
      sessionDate: "2026-06-01",
    };
    const first = await openSession(admin.sid, slot);
    expect(first.status).toBe(200);
    const session = (first.body as SuccessEnvelope<AttendanceSessionDetail>).data;
    expect(session.status).toBe("draft");
    expect(session.roster).toHaveLength(2);
    expect(session.roster.every((entry) => entry.status === null)).toBe(true);
    expect(session.counts.total).toBe(0);

    // Same slot again → the SAME session (never a second one).
    const again = await openSession(admin.sid, slot);
    expect((again.body as SuccessEnvelope<AttendanceSessionDetail>).data.id).toBe(
      session.id,
    );

    // A different period is a different session.
    const period = await openSession(admin.sid, { ...slot, periodNo: 1 });
    expect((period.body as SuccessEnvelope<AttendanceSessionDetail>).data.id).not.toBe(
      session.id,
    );

    // Bulk upsert: mark all present, then make one absent.
    const saved = await fx.sendWithCsrf(
      "put",
      admin.sid,
      `/api/v1/attendance/sessions/${session.id}/records`,
      {
        records: [
          { studentId: studentA, status: "present" },
          { studentId: session.roster[1]!.studentId, status: "absent", note: "Sick" },
        ],
      },
    );
    expect(saved.status).toBe(200);
    const savedDetail = (saved.body as SuccessEnvelope<AttendanceSessionDetail>).data;
    expect(savedDetail.counts).toEqual({
      present: 1,
      absent: 1,
      late: 0,
      excused: 0,
      total: 2,
    });
    const absentEntry = savedDetail.roster.find((r) => r.status === "absent");
    expect(absentEntry?.note).toBe("Sick");

    // A student from another section is rejected (must match active enrollment).
    const other = await addStudent(admin.sid, structure, "Att Student B1", "B");
    const wrong = await fx.sendWithCsrf(
      "put",
      admin.sid,
      `/api/v1/attendance/sessions/${session.id}/records`,
      { records: [{ studentId: other, status: "present" }] },
    );
    expect(wrong.status).toBe(422);
    expect(
      (wrong.body as ErrorEnvelope).error.fieldErrors?.records,
    ).toBeTruthy();

    // Duplicate student in one payload is rejected.
    const dup = await fx.sendWithCsrf(
      "put",
      admin.sid,
      `/api/v1/attendance/sessions/${session.id}/records`,
      {
        records: [
          { studentId: studentA, status: "present" },
          { studentId: studentA, status: "absent" },
        ],
      },
    );
    expect(dup.status).toBe(422);

    // List filters by class and date range.
    const list = await fx.authed(
      request(server()).get("/api/v1/attendance/sessions"),
      admin.sid,
    ).query({
      classId: structure.classAId,
      dateFrom: "2026-06-01",
      dateTo: "2026-06-30",
    });
    expect(list.status).toBe(200);
    const listData = (list.body as SuccessEnvelope<AttendanceSessionList>).data;
    expect(listData.totalItems).toBe(2);
    expect(listData.items.every((item) => item.classId === structure.classAId)).toBe(
      true,
    );
  });

  it("finalizes, applies the D-5 edit window and audits edits after finalize", async () => {
    const admin = await fx.registerAdmin("att-2");
    const structure = await createStructure(admin.sid, `B${fx.runId}`);
    const studentA = await addStudent(admin.sid, structure, "Att Student B1", "A");
    await addStudent(admin.sid, structure, "Att Student B2", "A");

    const opened = await openSession(admin.sid, {
      classId: structure.classAId,
      sectionId: structure.sectionAId,
      sessionDate: "2026-06-02",
    });
    const session = (opened.body as SuccessEnvelope<AttendanceSessionDetail>).data;
    await fx.sendWithCsrf(
      "put",
      admin.sid,
      `/api/v1/attendance/sessions/${session.id}/records`,
      {
        records: session.roster.map((entry) => ({
          studentId: entry.studentId,
          status: "present",
        })),
      },
    );

    // Finalize records the user and the timestamp.
    const finalized = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/attendance/sessions/${session.id}/finalize`,
      {},
    );
    expect(finalized.status).toBe(200);
    const finalizedDetail = (finalized.body as SuccessEnvelope<AttendanceSessionDetail>)
      .data;
    expect(finalizedDetail.status).toBe("finalized");
    expect(finalizedDetail.finalizedAt).not.toBeNull();

    // Finalizing twice → 409.
    const twice = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/attendance/sessions/${session.id}/finalize`,
      {},
    );
    expect(twice.status).toBe(409);

    // Inside the window (default 24h) the admin may edit without a reason and
    // the edit is audited.
    const within = await fx.sendWithCsrf(
      "put",
      admin.sid,
      `/api/v1/attendance/sessions/${session.id}/records`,
      { records: [{ studentId: studentA, status: "late" }] },
    );
    expect(within.status).toBe(200);
    const audits = await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `SELECT action, summary FROM audit_logs
       WHERE action IN ('attendance.records_updated', 'attendance.session_finalized')
       ORDER BY created_at ASC`,
    );
    const actions = audits.rows.map((row) => (row as { action: string }).action);
    expect(actions).toContain("attendance.session_finalized");
    expect(actions).toContain("attendance.records_updated");

    // A teacher assigned to this section: editable inside the window, blocked
    // outside it.
    const teacherUser = await fx.registerPlainUser("att-teacher");
    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: teacherUser.userId },
      `INSERT INTO school_memberships (school_id, user_id, role)
       VALUES ($1, $2, 'teacher')`,
      [admin.schoolId, teacherUser.userId],
    );
    const teacherSid = await fx.loginAs(
      teacherUser.email,
      teacherUser.password,
    );
    await fx.postWithCsrf(teacherSid, "/api/v1/auth/active-school", {
      schoolId: admin.schoolId,
    });
    const teacherProfile = await fx.postWithCsrf(admin.sid, "/api/v1/teachers", {
      employeeCode: `ATT-T-${fx.runId}`,
      fullName: "Attendance Teacher",
      userId: teacherUser.userId,
    });
    const teacherId = (teacherProfile.body as SuccessEnvelope<Teacher>).data.id;
    await fx.postWithCsrf(
      admin.sid,
      `/api/v1/teachers/${teacherId}/assignments`,
      {
        academicYearId: structure.yearId,
        classId: structure.classAId,
        sectionId: structure.sectionAId,
        isClassTeacher: true,
      },
    );

    const teacherWithin = await fx.sendWithCsrf(
      "put",
      teacherSid,
      `/api/v1/attendance/sessions/${session.id}/records`,
      { records: [{ studentId: studentA, status: "excused" }] },
    );
    expect(teacherWithin.status).toBe(200);

    // Close the edit window (0 hours) → teacher edits are refused, admin edits
    // need a reason.
    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `UPDATE school_settings SET attendance_edit_window_hours = 0 WHERE school_id = $1`,
      [admin.schoolId],
    );

    const teacherAfter = await fx.sendWithCsrf(
      "put",
      teacherSid,
      `/api/v1/attendance/sessions/${session.id}/records`,
      { records: [{ studentId: studentA, status: "present" }] },
    );
    expect(teacherAfter.status).toBe(403);
    expect(fx.errorCode(teacherAfter.body)).toBe("FORBIDDEN");

    const adminNoReason = await fx.sendWithCsrf(
      "put",
      admin.sid,
      `/api/v1/attendance/sessions/${session.id}/records`,
      { records: [{ studentId: studentA, status: "present" }] },
    );
    expect(adminNoReason.status).toBe(422);
    expect(
      (adminNoReason.body as ErrorEnvelope).error.fieldErrors?.reason,
    ).toBeTruthy();

    const adminWithReason = await fx.sendWithCsrf(
      "put",
      admin.sid,
      `/api/v1/attendance/sessions/${session.id}/records`,
      {
        records: [{ studentId: studentA, status: "present" }],
        reason: "Correction after parent call",
      },
    );
    expect(adminWithReason.status).toBe(200);

    // Reopen: a teacher is refused, the School Admin needs a reason and the
    // action is audited.
    const teacherReopen = await fx.postWithCsrf(
      teacherSid,
      `/api/v1/attendance/sessions/${session.id}/reopen`,
      { reason: "Please reopen" },
    );
    expect(teacherReopen.status).toBe(403);

    const adminReopen = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/attendance/sessions/${session.id}/reopen`,
      { reason: "Parent requested a correction" },
    );
    expect(adminReopen.status).toBe(200);
    const reopened = (adminReopen.body as SuccessEnvelope<AttendanceSessionDetail>).data;
    expect(reopened.status).toBe("draft");
    expect(reopened.reopenedReason).toBe("Parent requested a correction");
    expect(reopened.finalizedAt).toBeNull();

    const reopenAudit = await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `SELECT action FROM audit_logs WHERE action = 'attendance.session_reopened'`,
    );
    expect(reopenAudit.rows).toHaveLength(1);
  });

  it("limits a teacher to their assigned scope and isolates tenants", async () => {
    const admin = await fx.registerAdmin("att-3");
    const structure = await createStructure(admin.sid, `C${fx.runId}`);
    await addStudent(admin.sid, structure, "Att Student C1", "A");
    await addStudent(admin.sid, structure, "Att Student C2", "B");

    const teacherUser = await fx.registerPlainUser("att-scope");
    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: teacherUser.userId },
      `INSERT INTO school_memberships (school_id, user_id, role)
       VALUES ($1, $2, 'teacher')`,
      [admin.schoolId, teacherUser.userId],
    );
    const teacherSid = await fx.loginAs(
      teacherUser.email,
      teacherUser.password,
    );
    await fx.postWithCsrf(teacherSid, "/api/v1/auth/active-school", {
      schoolId: admin.schoolId,
    });
    const profile = await fx.postWithCsrf(admin.sid, "/api/v1/teachers", {
      employeeCode: `ATT-S-${fx.runId}`,
      fullName: "Scoped Teacher",
      userId: teacherUser.userId,
    });
    const teacherId = (profile.body as SuccessEnvelope<Teacher>).data.id;
    await fx.postWithCsrf(
      admin.sid,
      `/api/v1/teachers/${teacherId}/assignments`,
      {
        academicYearId: structure.yearId,
        classId: structure.classAId,
        sectionId: structure.sectionAId,
      },
    );

    // In scope: allowed.
    const inScope = await openSession(teacherSid, {
      classId: structure.classAId,
      sectionId: structure.sectionAId,
      sessionDate: "2026-06-03",
    });
    expect(inScope.status).toBe(200);
    const sessionId = (inScope.body as SuccessEnvelope<AttendanceSessionDetail>).data
      .id;

    // Out of scope: refused on create/open and invisible on read/list.
    const outOfScope = await openSession(teacherSid, {
      classId: structure.classBId,
      sectionId: structure.sectionBId,
      sessionDate: "2026-06-03",
    });
    expect(outOfScope.status).toBe(403);

    const adminOut = await openSession(admin.sid, {
      classId: structure.classBId,
      sectionId: structure.sectionBId,
      sessionDate: "2026-06-03",
    });
    const otherSessionId = (adminOut.body as SuccessEnvelope<AttendanceSessionDetail>)
      .data.id;
    const hidden = await fx.authed(
      request(server()).get(`/api/v1/attendance/sessions/${otherSessionId}`),
      teacherSid,
    );
    expect(hidden.status).toBe(404);

    const teacherList = await fx.authed(
      request(server()).get("/api/v1/attendance/sessions"),
      teacherSid,
    );
    const listData = (teacherList.body as SuccessEnvelope<AttendanceSessionList>).data;
    expect(listData.items.every((item) => item.sectionId === structure.sectionAId)).toBe(
      true,
    );
    expect(listData.items.some((item) => item.id === sessionId)).toBe(true);

    // Another tenant cannot read the session at all.
    const otherAdmin = await fx.registerAdmin("att-other");
    const foreign = await fx.authed(
      request(server()).get(`/api/v1/attendance/sessions/${sessionId}`),
      otherAdmin.sid,
    );
    expect(foreign.status).toBe(404);
    const foreignList = await fx.authed(
      request(server()).get("/api/v1/attendance/sessions"),
      otherAdmin.sid,
    );
    expect(
      (foreignList.body as SuccessEnvelope<AttendanceSessionList>).data.totalItems,
    ).toBe(0);
  });

  it("computes the summary including the cancelled-session policy", async () => {
    const admin = await fx.registerAdmin("att-4");
    const structure = await createStructure(admin.sid, `D${fx.runId}`);
    const studentA = await addStudent(admin.sid, structure, "Att Student D1", "A");
    const studentB = await addStudent(admin.sid, structure, "Att Student D2", "A");

    const opened = await openSession(admin.sid, {
      classId: structure.classAId,
      sectionId: structure.sectionAId,
      sessionDate: "2026-06-04",
    });
    const session = (opened.body as SuccessEnvelope<AttendanceSessionDetail>).data;
    await fx.sendWithCsrf(
      "put",
      admin.sid,
      `/api/v1/attendance/sessions/${session.id}/records`,
      {
        records: [
          { studentId: studentA, status: "present" },
          { studentId: studentB, status: "absent" },
        ],
      },
    );

    const summary = await fx.authed(
      request(server())
        .get("/api/v1/attendance/summary")
        .query({ dateFrom: "2026-06-01", dateTo: "2026-06-30" }),
      admin.sid,
    );
    expect(summary.status).toBe(200);
    const data = (summary.body as SuccessEnvelope<AttendanceSummary>).data;
    expect(data.totals.sessions).toBe(1);
    expect(data.totals.present).toBe(1);
    expect(data.totals.absent).toBe(1);
    expect(data.totals.percentage).toBe(50);
    expect(data.cancelledSessionsCounted).toBe(false);
    expect(data.byStudent).toHaveLength(2);
    const absentStudent = data.byStudent.find((row) => row.studentId === studentB);
    expect(absentStudent?.percentage).toBe(0);

    // A cancelled session's records only count when the school policy says so.
    const cancelledSession = await openSession(admin.sid, {
      classId: structure.classAId,
      sectionId: structure.sectionAId,
      sessionDate: "2026-06-05",
    });
    const cancelledId = (
      cancelledSession.body as SuccessEnvelope<AttendanceSessionDetail>
    ).data.id;
    await fx.sendWithCsrf(
      "put",
      admin.sid,
      `/api/v1/attendance/sessions/${cancelledId}/records`,
      {
        records: [
          { studentId: studentA, status: "present" },
          { studentId: studentB, status: "present" },
        ],
      },
    );
    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `UPDATE attendance_sessions SET status = 'cancelled' WHERE id = $1`,
      [cancelledId],
    );

    const off = await fx.authed(
      request(server())
        .get("/api/v1/attendance/summary")
        .query({ dateFrom: "2026-06-01", dateTo: "2026-06-30" }),
      admin.sid,
    );
    const offData = (off.body as SuccessEnvelope<AttendanceSummary>).data;
    expect(offData.totals.sessions).toBe(1);
    expect(offData.totals.present).toBe(1);

    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `UPDATE school_settings SET cancelled_sessions_count_in_percentage = true WHERE school_id = $1`,
      [admin.schoolId],
    );
    const on = await fx.authed(
      request(server())
        .get("/api/v1/attendance/summary")
        .query({ dateFrom: "2026-06-01", dateTo: "2026-06-30" }),
      admin.sid,
    );
    const onData = (on.body as SuccessEnvelope<AttendanceSummary>).data;
    expect(onData.cancelledSessionsCounted).toBe(true);
    expect(onData.totals.sessions).toBe(2);
    expect(onData.totals.present).toBe(3);
    expect(onData.totals.percentage).toBe(75);
  });
});
