import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  AttendanceReport,
  AttendanceSessionDetail,
  Exam,
  FeeReport,
  FeeType,
  GradingScale,
  Invoice,
  MarksGrid,
  Payment,
  ReportExport,
  ReportExportList,
  ResultReport,
  Student,
  StudentReport,
  SuccessEnvelope,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P13-01/P13-02 integration: report previews (students, attendance summary,
// fee collection/outstanding, result summary) whose totals reconcile with the
// detail rows, filters, tenant/permission scope, and the CSV exporter
// (formula-injection neutralisation, UTF-8 BOM, locale-neutral values, row
// limit, idempotent create, audit, streaming download).

const fx = new P5Fixture();

beforeAll(async () => {
  await fx.start();
});

afterAll(async () => {
  await fx.stop();
});

function data<T>(res: request.Response): T {
  return (res.body as SuccessEnvelope<T>).data;
}

const BANDS = [
  {
    minPercent: "40",
    maxPercent: "100",
    gradeLabel: "A",
    gradePoint: "5.00",
    isPass: true,
  },
  {
    minPercent: "0",
    maxPercent: "39.99",
    gradeLabel: "F",
    gradePoint: "0.00",
    isPass: false,
  },
];

let adminSid = "";
let adminUserId = "";
let schoolId = "";
let otherSid = "";
let teacherSid = "";

let yearId = "";
let classId = "";
let sectionId = "";
let subjectId = "";
const studentIds: string[] = [];
let hostileStudentId = "";
let examId = "";
let feeTypeId = "";
let exportedId = "";

async function addMember(
  label: string,
  role: "teacher" | "accountant",
): Promise<{ sid: string; userId: string }> {
  const user = await fx.registerPlainUser(label);
  await fx.ownerRun(
    { schoolId, userId: adminUserId },
    `INSERT INTO school_memberships (school_id, user_id, role, status)
     VALUES ($1, $2, $3, 'active')`,
    [schoolId, user.userId, role],
  );
  const sid = await fx.loginAs(user.email, user.password);
  const switched = await fx.postWithCsrf(sid, "/api/v1/auth/active-school", {
    schoolId,
  });
  expect(switched.status).toBe(200);
  return { sid, userId: user.userId };
}

async function createStudent(
  fullName: string,
  rollNo: number,
): Promise<Student> {
  const created = await fx.postWithCsrf(adminSid, "/api/v1/students", {
    fullName,
    ...(rollNo === 1
      ? {
          guardians: [
            {
              fullName: "Guardian Rahman",
              phone: "01711111111",
              relation: "father",
              isPrimary: true,
            },
          ],
        }
      : {}),
    enrollment: {
      academicYearId: yearId,
      classId,
      sectionId,
      rollNo,
    },
  });
  if (created.status !== 201) {
    throw new Error(
      `student create failed: ${created.status} ${JSON.stringify(created.body)}`,
    );
  }
  return data<Student>(created);
}

async function openSession(
  sessionDate: string,
): Promise<AttendanceSessionDetail> {
  const res = await fx.postWithCsrf(adminSid, "/api/v1/attendance/sessions", {
    classId,
    sectionId,
    sessionDate,
  });
  if (res.status !== 200) {
    throw new Error(
      `attendance session failed: ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  return data<AttendanceSessionDetail>(res);
}

type AttendanceMark = "present" | "absent" | "late" | "excused";

async function saveRecords(
  sessionId: string,
  statuses: readonly AttendanceMark[],
): Promise<void> {
  const saved = await fx.sendWithCsrf(
    "put",
    adminSid,
    `/api/v1/attendance/sessions/${sessionId}/records`,
    {
      records: studentIds.map((studentId, index) => ({
        studentId,
        status: statuses[index] ?? "present",
      })),
    },
  );
  expect(saved.status).toBe(200);
}

beforeAll(async () => {
  const admin = await fx.registerAdmin("p13-reports");
  adminSid = admin.sid;
  adminUserId = admin.userId;
  schoolId = admin.schoolId;

  const other = await fx.registerAdmin("p13-reports-other");
  otherSid = other.sid;

  // Structure -------------------------------------------------------------
  const year = await fx.postWithCsrf(adminSid, "/api/v1/academic-years", {
    name: "Year 2026",
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
  });
  yearId = data<{ id: string }>(year).id;
  await fx.postWithCsrf(
    adminSid,
    `/api/v1/academic-years/${yearId}/set-current`,
    {},
  );
  const klass = await fx.postWithCsrf(adminSid, "/api/v1/classes", {
    name: "Class 5",
    code: "C5",
  });
  classId = data<{ id: string }>(klass).id;
  const section = await fx.postWithCsrf(adminSid, "/api/v1/sections", {
    classId,
    name: "A",
    capacity: 40,
  });
  sectionId = data<{ id: string }>(section).id;
  const subject = await fx.postWithCsrf(adminSid, "/api/v1/subjects", {
    name: "Mathematics",
    code: "MATH",
  });
  subjectId = data<{ id: string }>(subject).id;

  // Students --------------------------------------------------------------
  studentIds.push((await createStudent("Ayesha Rahman", 1)).id);
  studentIds.push((await createStudent("Bashir Khan", 2)).id);
  const hostile = await createStudent("=SUM(A1:A2)", 3);
  studentIds.push(hostile.id);
  hostileStudentId = hostile.id;

  // Attendance ------------------------------------------------------------
  const sessionOne = await openSession("2026-06-01");
  await saveRecords(sessionOne.id, ["present", "absent", "late"]);
  const sessionTwo = await openSession("2026-06-02");
  await saveRecords(sessionTwo.id, ["present", "present", "excused"]);

  // Fees ------------------------------------------------------------------
  const feeType = await fx.postWithCsrf(adminSid, "/api/v1/fee-types", {
    name: "Tuition",
    code: "tuition",
  });
  expect(feeType.status).toBe(201);
  feeTypeId = data<FeeType>(feeType).id;

  const invoiceOne = await fx.postWithCsrf(adminSid, "/api/v1/invoices", {
    studentId: studentIds[0],
    feeTypeId,
    description: "Tuition term 1",
    amountDue: "1000.00",
    dueDate: "2026-06-15",
  });
  expect(invoiceOne.status).toBe(201);
  expect(data<Invoice>(invoiceOne).payable).toBe("1000.00");

  const invoiceTwo = await fx.postWithCsrf(adminSid, "/api/v1/invoices", {
    studentId: studentIds[1],
    feeTypeId,
    description: "Tuition term 1",
    amountDue: "500.00",
    discount: "100.00",
    waiverReason: "Sibling discount",
    dueDate: "2026-06-15",
  });
  expect(invoiceTwo.status).toBe(201);
  expect(data<Invoice>(invoiceTwo).payable).toBe("400.00");

  // Allow the recorder to verify (D-6 override) so the report has a verified
  // payment with an active allocation.
  await fx.ownerRun(
    { schoolId, userId: adminUserId },
    `UPDATE school_settings SET allow_payment_self_verify = true WHERE school_id = $1`,
    [schoolId],
  );
  const paymentRes = await fx
    .postWithCsrf(adminSid, "/api/v1/payments", {
      studentId: studentIds[0],
      amount: "600.00",
      method: "cash",
      paidOn: "2026-06-10",
    })
    .set("Idempotency-Key", `p13-payment-${fx.runId}`);
  expect(paymentRes.status).toBe(201);
  const paymentId = data<Payment>(paymentRes).id;
  const verified = await fx.postWithCsrf(
    adminSid,
    `/api/v1/payments/${paymentId}/verify`,
    {},
  );
  expect(verified.status).toBe(200);

  // Exams & results -------------------------------------------------------
  const scale = await fx.postWithCsrf(adminSid, "/api/v1/grading-scales", {
    name: "Report Scale",
    isDefault: true,
    bands: BANDS,
  });
  const scaleId = data<GradingScale>(scale).id;
  const exam = await fx.postWithCsrf(adminSid, "/api/v1/exams", {
    academicYearId: yearId,
    classId,
    name: "Half Yearly",
    gradingScaleId: scaleId,
    startsOn: "2026-07-01",
    endsOn: "2026-07-10",
    subjects: [{ subjectId, maxMarks: "100", passMarks: "33" }],
  });
  expect(exam.status).toBe(201);
  examId = data<Exam>(exam).id;
  await fx.postWithCsrf(adminSid, `/api/v1/exams/${examId}/status`, {
    status: "marks_entry",
  });
  const grid = await fx.authed(
    request(fx.app.getHttpServer()).get(`/api/v1/exams/${examId}/marks`),
    adminSid,
  );
  const examSubjectId = data<MarksGrid>(grid).subjects[0]?.id;
  const marks = await fx.sendWithCsrf(
    "put",
    adminSid,
    `/api/v1/exams/${examId}/marks`,
    {
      rows: [
        {
          examSubjectId,
          studentId: studentIds[0],
          status: "present",
          marksObtained: "90",
        },
        {
          examSubjectId,
          studentId: studentIds[1],
          status: "present",
          marksObtained: "50",
        },
        {
          examSubjectId,
          studentId: hostileStudentId,
          status: "present",
          marksObtained: "20",
        },
      ],
    },
  );
  expect(marks.status).toBe(200);
  const preview = await fx.postWithCsrf(
    adminSid,
    `/api/v1/exams/${examId}/status`,
    {
      status: "preview",
    },
  );
  expect(preview.status).toBe(200);
  const published = await fx.postWithCsrf(
    adminSid,
    `/api/v1/exams/${examId}/status`,
    {
      status: "published",
    },
  );
  expect(published.status).toBe(200);

  // A teacher member (reports.view, no reports.export) assigned to the class.
  const teacher = await addMember("p13-teacher", "teacher");
  teacherSid = teacher.sid;
  const profile = await fx.postWithCsrf(adminSid, "/api/v1/teachers", {
    employeeCode: "EMP-1301",
    fullName: "Reports Teacher",
    userId: teacher.userId,
  });
  expect(profile.status).toBe(201);
  const assignment = await fx.postWithCsrf(
    adminSid,
    `/api/v1/teachers/${data<{ id: string }>(profile).id}/assignments`,
    { academicYearId: yearId, classId, sectionId },
  );
  expect(assignment.status).toBe(200);
});

async function getReport<T>(path: string, sid: string = adminSid): Promise<T> {
  const res = await fx.authed(
    request(fx.app.getHttpServer()).get(`/api/v1/reports/${path}`),
    sid,
  );
  expect(res.status).toBe(200);
  return data<T>(res);
}

describe("P13-01: report queries", () => {
  it("students report: totals reconcile with the detail rows and filters apply", async () => {
    const report = await getReport<StudentReport>("students");
    expect(report.totalItems).toBe(3);
    expect(report.items).toHaveLength(3);
    expect(report.totals).toEqual({
      students: 3,
      active: 3,
      inactive: 0,
      graduated: 0,
      transferred: 0,
    });
    expect(report.totals.students).toBe(report.items.length);

    const first = report.items.find((row) => row.fullName === "Ayesha Rahman");
    expect(first?.studentCode).toMatch(/^\d{4}-\d{4}$/);
    expect(first?.className).toBe("Class 5");
    expect(first?.sectionName).toBe("A");
    expect(first?.guardianName).toBe("Guardian Rahman");

    const filtered = await getReport<StudentReport>(
      `students?classId=${classId}`,
    );
    expect(filtered.totalItems).toBe(3);
    const searched = await getReport<StudentReport>("students?search=Ayesha");
    expect(searched.totalItems).toBe(1);
    expect(searched.totals.students).toBe(1);
    const inactive = await getReport<StudentReport>("students?status=inactive");
    expect(inactive.totalItems).toBe(0);
  });

  it("attendance summary: row counts sum to the totals and the percentage follows the policy", async () => {
    const report = await getReport<AttendanceReport>("attendance");
    expect(report.items).toHaveLength(3);
    expect(report.totals).toMatchObject({
      students: 3,
      sessions: 2,
      present: 3,
      absent: 1,
      late: 1,
      excused: 1,
      total: 6,
      percentage: "66.67",
    });
    const sum = report.items.reduce(
      (acc, row) => ({
        present: acc.present + row.present,
        absent: acc.absent + row.absent,
        late: acc.late + row.late,
        excused: acc.excused + row.excused,
        total: acc.total + row.total,
      }),
      { present: 0, absent: 0, late: 0, excused: 0, total: 0 },
    );
    expect(sum).toEqual({
      present: report.totals.present,
      absent: report.totals.absent,
      late: report.totals.late,
      excused: report.totals.excused,
      total: report.totals.total,
    });
    const ayesha = report.items.find((row) => row.fullName === "Ayesha Rahman");
    expect(ayesha).toMatchObject({
      sessions: 2,
      present: 2,
      percentage: "100.00",
    });

    const oneDay = await getReport<AttendanceReport>(
      "attendance?from=2026-06-02&to=2026-06-02",
    );
    expect(oneDay.totalItems).toBe(3);
    expect(oneDay.totals).toMatchObject({
      sessions: 1,
      present: 2,
      absent: 0,
      late: 0,
      excused: 1,
      total: 3,
      percentage: "66.67",
    });
  });

  it("fee report: totals match the sum of student rows and the invoice balances", async () => {
    const report = await getReport<FeeReport>("fees");
    expect(report.totalItems).toBe(2);
    expect(report.totals).toEqual({
      students: 2,
      invoiced: "1400.00",
      paid: "600.00",
      outstanding: "800.00",
    });

    let invoiced = 0n;
    let paid = 0n;
    let outstanding = 0n;
    for (const row of report.items) {
      invoiced += BigInt(Math.round(Number(row.invoiced) * 100));
      paid += BigInt(Math.round(Number(row.paid) * 100));
      outstanding += BigInt(Math.round(Number(row.outstanding) * 100));
      expect(Number(row.invoiced) - Number(row.paid)).toBeCloseTo(
        Number(row.outstanding),
        2,
      );
    }
    expect(invoiced / 100n).toBe(1400n);
    expect(paid / 100n).toBe(600n);
    expect(outstanding / 100n).toBe(800n);

    const onlyPaid = report.items.find(
      (row) => row.fullName === "Ayesha Rahman",
    );
    expect(onlyPaid).toMatchObject({
      invoiced: "1000.00",
      paid: "600.00",
      outstanding: "400.00",
    });

    const past = await getReport<FeeReport>("fees?from=2026-07-01");
    expect(past.totalItems).toBe(0);
    expect(past.totals.outstanding).toBe("0.00");
  });

  it("restricts the fee report to school admins and accountants", async () => {
    const teacherRes = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/reports/fees"),
      teacherSid,
    );
    expect(teacherRes.status).toBe(403);
    expect((teacherRes.body as { error?: { code?: string } }).error?.code).toBe(
      "FORBIDDEN",
    );
    const accountant = await addMember("p13-accountant", "accountant");
    const report = await getReport<FeeReport>("fees", accountant.sid);
    expect(report.totals.students).toBeGreaterThanOrEqual(0);
  });

  it("result summary: totals reconcile and the exam filter narrows the rows", async () => {
    const report = await getReport<ResultReport>("results");
    expect(report.items).toHaveLength(3);
    expect(report.items.map((row) => row.percentage)).toEqual([
      "90.00",
      "50.00",
      "20.00",
    ]);
    expect(report.totals).toEqual({
      results: 3,
      passed: 2,
      failed: 1,
      averagePercentage: "53.33",
    });
    expect(report.totals.passed + report.totals.failed).toBe(
      report.totals.results,
    );

    const narrowed = await getReport<ResultReport>(`results?examId=${examId}`);
    expect(narrowed.totalItems).toBe(3);
    const publishedOnly = await getReport<ResultReport>(
      `results?examId=${examId}&search=Bashir`,
    );
    expect(publishedOnly.totalItems).toBe(1);
    expect(publishedOnly.items[0]?.fullName).toBe("Bashir Khan");
  });

  it("scopes reports per tenant and role (teacher sees assigned classes only)", async () => {
    const otherStudents = await getReport<StudentReport>("students", otherSid);
    expect(otherStudents.totalItems).toBe(0);
    expect(otherStudents.totals.students).toBe(0);

    const teacherReport = await getReport<AttendanceReport>(
      "attendance",
      teacherSid,
    );
    expect(teacherReport.totalItems).toBe(3);
    expect(teacherReport.totals.total).toBe(6);

    // A teacher without an assignment sees nothing (scope = empty).
    const unassigned = await fx.registerAdmin("p13-unassigned-teacher");
    const user = await fx.registerPlainUser("p13-plain-teacher");
    await fx.ownerRun(
      { schoolId: unassigned.schoolId, userId: unassigned.userId },
      `INSERT INTO school_memberships (school_id, user_id, role, status)
       VALUES ($1, $2, 'teacher', 'active')`,
      [unassigned.schoolId, user.userId],
    );
    const unassignedSid = await fx.loginAs(user.email, user.password);
    await fx.postWithCsrf(unassignedSid, "/api/v1/auth/active-school", {
      schoolId: unassigned.schoolId,
    });
    const empty = await getReport<StudentReport>("students", unassignedSid);
    expect(empty.totalItems).toBe(0);
  });
});

describe("P13-02: CSV exports", () => {
  it("blocks export without the reports.export permission (teacher 403)", async () => {
    const denied = await fx
      .postWithCsrf(teacherSid, "/api/v1/reports/exports", {
        reportType: "students",
        filters: {},
      })
      .set("Idempotency-Key", `p13-denied-${fx.runId}`);
    expect(denied.status).toBe(403);

    const list = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/reports/exports"),
      teacherSid,
    );
    expect(list.status).toBe(403);
  });

  it("requires an Idempotency-Key and creates the export once (replay returns the same row)", async () => {
    const missing = await fx.postWithCsrf(adminSid, "/api/v1/reports/exports", {
      reportType: "students",
      filters: {},
    });
    expect(missing.status).toBe(400);
    expect(fx.errorCode(missing.body)).toBe("VALIDATION_ERROR");

    const key = `p13-export-students-${fx.runId}`;
    const created = await fx
      .postWithCsrf(adminSid, "/api/v1/reports/exports", {
        reportType: "students",
        filters: {},
      })
      .set("Idempotency-Key", key);
    expect(created.status).toBe(201);
    const exportRow = data<ReportExport>(created);
    exportedId = exportRow.id;
    expect(exportRow.reportType).toBe("students");
    expect(exportRow.status).toBe("ready");
    expect(exportRow.rowCount).toBe(3);
    expect(exportRow.downloadAvailable).toBe(true);

    const replay = await fx
      .postWithCsrf(adminSid, "/api/v1/reports/exports", {
        reportType: "students",
        filters: {},
      })
      .set("Idempotency-Key", key);
    expect(replay.status).toBe(201);
    expect(data<ReportExport>(replay).id).toBe(exportRow.id);

    const count = await fx.ownerRun(
      { schoolId, userId: adminUserId },
      `SELECT count(*)::int AS total FROM report_exports WHERE school_id = $1 AND report_type = 'students'`,
      [schoolId],
    );
    expect(count.rows[0]?.total).toBe(1);

    const conflict = await fx
      .postWithCsrf(adminSid, "/api/v1/reports/exports", {
        reportType: "students",
        filters: { status: "active" },
      })
      .set("Idempotency-Key", key);
    expect(conflict.status).toBe(409);
  });

  it("downloads a BOM-prefixed CSV with hostile cells neutralised", async () => {
    const res = await fx.authed(
      request(fx.app.getHttpServer()).get(
        `/api/v1/reports/exports/${exportedId}/download`,
      ),
      adminSid,
    );
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toContain("attachment;");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");

    const text = res.text;
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text
      .slice(1)
      .split("\r\n")
      .filter((line) => line.length > 0);
    expect(lines[0]).toBe(
      "Student code,Full name,Gender,Date of birth,Status,Admitted on,Class,Section,Roll no,Guardian name,Guardian phone",
    );
    expect(lines).toHaveLength(4);
    expect(text).toContain("'=SUM(A1:A2)");
    expect(text).not.toContain("\n=SUM(A1:A2)");

    const audit = await fx.ownerRun(
      { schoolId, userId: adminUserId },
      `SELECT action FROM audit_logs
        WHERE school_id = $1 AND action IN ('report.exported', 'report.export_downloaded')
        ORDER BY action`,
      [schoolId],
    );
    const actions = audit.rows.map((row) => row.action as string);
    expect(actions).toContain("report.exported");
    expect(actions).toContain("report.export_downloaded");
  });

  it("lists the export history and blocks cross-tenant downloads (404)", async () => {
    const list = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/reports/exports"),
      adminSid,
    );
    expect(list.status).toBe(200);
    const history = data<ReportExportList>(list);
    expect(history.totalItems).toBe(1);
    expect(history.items[0]?.id).toBe(exportedId);
    expect(history.items[0]?.rowCount).toBe(3);

    const foreign = await fx.authed(
      request(fx.app.getHttpServer()).get(
        `/api/v1/reports/exports/${exportedId}/download`,
      ),
      otherSid,
    );
    expect(foreign.status).toBe(404);
  });

  it("keeps money values locale-neutral in the fee CSV", async () => {
    const created = await fx
      .postWithCsrf(adminSid, "/api/v1/reports/exports", {
        reportType: "fees",
        filters: { classId },
      })
      .set("Idempotency-Key", `p13-export-fees-${fx.runId}`);
    expect(created.status).toBe(201);
    const exportRow = data<ReportExport>(created);
    expect(exportRow.rowCount).toBe(2);

    const res = await fx.authed(
      request(fx.app.getHttpServer()).get(
        `/api/v1/reports/exports/${exportRow.id}/download`,
      ),
      adminSid,
    );
    expect(res.status).toBe(200);
    const text = res.text;
    expect(text).toContain("1000.00,600.00,400.00");
    expect(text).toContain("400.00,0.00,400.00");
    expect(text).not.toContain("1,000.00");
    expect(text.split("\r\n")[0]?.slice(1)).toBe(
      "Student code,Full name,Class,Section,Invoiced,Paid,Outstanding",
    );
  });

  it("enforces the row limit (more than 5000 rows is blocked with 422)", async () => {
    const bulk = await fx.registerAdmin("p13-bulk");
    await fx.ownerRun(
      { schoolId: bulk.schoolId, userId: bulk.userId },
      `INSERT INTO students (school_id, student_code, full_name)
       SELECT $1, 'BULK-' || lpad(g::text, 5, '0'), 'Bulk Student ' || g
         FROM generate_series(1, 5001) g`,
      [bulk.schoolId],
    );
    const blocked = await fx
      .postWithCsrf(bulk.sid, "/api/v1/reports/exports", {
        reportType: "students",
        filters: {},
      })
      .set("Idempotency-Key", `p13-bulk-${fx.runId}`);
    expect(blocked.status).toBe(422);
    const error = blocked.body as {
      error: {
        code: string;
        message: string;
        fieldErrors?: Record<string, string>;
      };
    };
    expect(error.error.code).toBe("VALIDATION_ERROR");
    expect(error.error.message).toContain("5000");
    expect(error.error.fieldErrors?.filters).toBeTruthy();

    // The preview still works and reports the full count.
    const preview = await getReport<StudentReport>("students", bulk.sid);
    expect(preview.totalItems).toBe(5001);
  });
});
