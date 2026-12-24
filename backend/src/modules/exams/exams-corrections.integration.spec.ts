import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  CorrectResultResponse,
  Exam,
  GradingScale,
  MarksGrid,
  Student,
  SuccessEnvelope,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P11-05 integration: the published-result correction workflow — reason is
// mandatory, old → new values are stored, the result (and every rank of the
// exam) is recalculated from the frozen scale snapshot, the audit trail
// records it, and a direct edit after publish stays impossible.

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
    minPercent: "80",
    maxPercent: "100",
    gradeLabel: "A+",
    gradePoint: "5.00",
    isPass: true,
  },
  {
    minPercent: "70",
    maxPercent: "79.99",
    gradeLabel: "A",
    gradePoint: "4.00",
    isPass: true,
  },
  {
    minPercent: "60",
    maxPercent: "69.99",
    gradeLabel: "A-",
    gradePoint: "3.50",
    isPass: true,
  },
  {
    minPercent: "50",
    maxPercent: "59.99",
    gradeLabel: "B",
    gradePoint: "3.00",
    isPass: true,
  },
  {
    minPercent: "40",
    maxPercent: "49.99",
    gradeLabel: "C",
    gradePoint: "2.00",
    isPass: true,
  },
  {
    minPercent: "33",
    maxPercent: "39.99",
    gradeLabel: "D",
    gradePoint: "1.00",
    isPass: true,
  },
  {
    minPercent: "0",
    maxPercent: "32.99",
    gradeLabel: "F",
    gradePoint: "0.00",
    isPass: false,
  },
];

let sid = "";
let adminUserId = "";
let schoolId = "";
let examId = "";
let mathExam: string | undefined;
let physicsExam: string | undefined;
const studentIds: string[] = [];

interface ResultRecord {
  student_id: string;
  total_marks: string;
  percentage: string;
  grade_label: string;
  is_pass: boolean;
  rank: number | null;
}

async function resultsOf(): Promise<ResultRecord[]> {
  const rows = await fx.ownerRun(
    { schoolId, userId: adminUserId },
    `SELECT student_id, total_marks::text AS total_marks, percentage::text AS percentage,
            grade_label, is_pass, rank
       FROM exam_results WHERE exam_id = $1 ORDER BY rank`,
    [examId],
  );
  return rows.rows as ResultRecord[];
}

async function setStatus(status: string): Promise<request.Response> {
  return fx.postWithCsrf(sid, `/api/v1/exams/${examId}/status`, { status });
}

beforeAll(async () => {
  const admin = await fx.registerAdmin("p11-corrections");
  sid = admin.sid;
  adminUserId = admin.userId;
  schoolId = admin.schoolId;

  const year = await fx.postWithCsrf(sid, "/api/v1/academic-years", {
    name: "Year Corrections",
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
  });
  const yearId = data<{ id: string }>(year).id;
  await fx.postWithCsrf(
    sid,
    `/api/v1/academic-years/${yearId}/set-current`,
    {},
  );

  const klass = await fx.postWithCsrf(sid, "/api/v1/classes", {
    name: "Class 11",
    code: "C11",
  });
  const classId = data<{ id: string }>(klass).id;
  const section = await fx.postWithCsrf(sid, "/api/v1/sections", {
    classId,
    name: "A",
    capacity: 40,
  });
  const sectionId = data<{ id: string }>(section).id;

  const math = await fx.postWithCsrf(sid, "/api/v1/subjects", {
    name: "Mathematics",
    code: "MC",
  });
  const physics = await fx.postWithCsrf(sid, "/api/v1/subjects", {
    name: "Physics",
    code: "PC",
  });

  for (let index = 0; index < 2; index += 1) {
    const created = await fx.postWithCsrf(sid, "/api/v1/students", {
      fullName: `Correction Student ${index + 1}`,
      enrollment: {
        academicYearId: yearId,
        classId,
        sectionId,
        rollNo: index + 1,
      },
    });
    expect(created.status).toBe(201);
    studentIds.push(data<Student>(created).id);
  }

  const scale = await fx.postWithCsrf(sid, "/api/v1/grading-scales", {
    name: "Correction Scale",
    isDefault: true,
    bands: BANDS,
  });
  const scaleId = data<GradingScale>(scale).id;

  const exam = await fx.postWithCsrf(sid, "/api/v1/exams", {
    academicYearId: yearId,
    classId,
    name: "Correction Exam",
    gradingScaleId: scaleId,
    startsOn: "2026-11-01",
    endsOn: "2026-11-10",
    subjects: [
      {
        subjectId: data<{ id: string }>(math).id,
        maxMarks: "100",
        passMarks: "33",
      },
      {
        subjectId: data<{ id: string }>(physics).id,
        maxMarks: "100",
        passMarks: "33",
      },
    ],
  });
  expect(exam.status).toBe(201);
  examId = data<Exam>(exam).id;

  expect((await setStatus("marks_entry")).status).toBe(200);
  const grid = await fx.authed(
    request(fx.app.getHttpServer()).get(`/api/v1/exams/${examId}/marks`),
    sid,
  );
  const marksGrid = data<MarksGrid>(grid);
  const mathSubjectId = data<{ id: string }>(math).id;
  const physicsSubjectId = data<{ id: string }>(physics).id;
  mathExam = marksGrid.subjects.find(
    (subject) => subject.subjectId === mathSubjectId,
  )?.id;
  physicsExam = marksGrid.subjects.find(
    (subject) => subject.subjectId === physicsSubjectId,
  )?.id;

  const saved = await fx.sendWithCsrf(
    "put",
    sid,
    `/api/v1/exams/${examId}/marks`,
    {
      rows: [
        {
          examSubjectId: mathExam,
          studentId: studentIds[0],
          status: "present",
          marksObtained: "85",
        },
        {
          examSubjectId: physicsExam,
          studentId: studentIds[0],
          status: "present",
          marksObtained: "90",
        },
        {
          examSubjectId: mathExam,
          studentId: studentIds[1],
          status: "present",
          marksObtained: "50",
        },
        {
          examSubjectId: physicsExam,
          studentId: studentIds[1],
          status: "present",
          marksObtained: "20",
        },
      ],
    },
  );
  expect(saved.status).toBe(200);
  expect((await setStatus("preview")).status).toBe(200);
});

describe("P11-05: correction rules", () => {
  it("refuses corrections before the exam is published (409)", async () => {
    const res = await fx.postWithCsrf(
      sid,
      `/api/v1/exams/${examId}/results/${studentIds[1]}/corrections`,
      {
        examSubjectId: physicsExam,
        status: "present",
        marksObtained: "60",
        reason: "Recheck of the answer script",
      },
    );
    expect(res.status).toBe(409);
  });

  it("requires a reason of at least 5 characters after publishing (422)", async () => {
    expect((await setStatus("published")).status).toBe(200);
    const res = await fx.postWithCsrf(
      sid,
      `/api/v1/exams/${examId}/results/${studentIds[1]}/corrections`,
      {
        examSubjectId: physicsExam,
        status: "present",
        marksObtained: "60",
        reason: "oops",
      },
    );
    expect(res.status).toBe(422);
  });

  it("rejects marks above the subject maximum (422)", async () => {
    const res = await fx.postWithCsrf(
      sid,
      `/api/v1/exams/${examId}/results/${studentIds[1]}/corrections`,
      {
        examSubjectId: physicsExam,
        status: "present",
        marksObtained: "101",
        reason: "Recheck of the answer script",
      },
    );
    expect(res.status).toBe(422);
  });

  it("applies a correction, stores old → new values and recalculates rank", async () => {
    const before = await resultsOf();
    expect(before.find((row) => row.student_id === studentIds[0])?.rank).toBe(
      1,
    );

    const res = await fx.postWithCsrf(
      sid,
      `/api/v1/exams/${examId}/results/${studentIds[1]}/corrections`,
      {
        examSubjectId: physicsExam,
        status: "present",
        marksObtained: "100",
        reason: "Recheck of the answer script",
      },
    );
    expect(res.status).toBe(200);
    const body = data<CorrectResultResponse>(res);
    expect(body.correction.oldMarks).toBe("20.00");
    expect(body.correction.newMarks).toBe("100.00");
    expect(body.correction.oldStatus).toBe("present");
    expect(body.correction.newStatus).toBe("present");
    expect(body.correction.reason).toBe("Recheck of the answer script");
    expect(body.result.totalMarks).toBe("150.00");
    expect(body.result.percentage).toBe("75.00");
    expect(body.result.gradeLabel).toBe("A");
    expect(body.result.isPass).toBe(true);

    // A second correction pushes student 2 above student 1 → ranks swap.
    const second = await fx.postWithCsrf(
      sid,
      `/api/v1/exams/${examId}/results/${studentIds[1]}/corrections`,
      {
        examSubjectId: mathExam,
        status: "present",
        marksObtained: "90",
        reason: "Totals were misread during entry",
      },
    );
    expect(second.status).toBe(200);
    const secondBody = data<CorrectResultResponse>(second);
    expect(secondBody.result.totalMarks).toBe("190.00");
    expect(secondBody.result.percentage).toBe("95.00");
    expect(secondBody.result.gradeLabel).toBe("A+");
    expect(secondBody.result.rank).toBe(1);

    const after = await resultsOf();
    expect(after.find((row) => row.student_id === studentIds[1])?.rank).toBe(1);
    expect(after.find((row) => row.student_id === studentIds[0])?.rank).toBe(2);
  });

  it("stores the correction rows and audits result.corrected", async () => {
    const rows = await fx.ownerRun(
      { schoolId, userId: adminUserId },
      `SELECT old_status, new_status, old_marks::text AS old_marks,
              new_marks::text AS new_marks, reason, corrected_by
         FROM result_corrections WHERE exam_id = $1 ORDER BY created_at`,
      [examId],
    );
    expect(rows.rows).toHaveLength(2);
    const first = rows.rows[0] as {
      old_status: string;
      new_status: string;
      old_marks: string;
      new_marks: string;
      reason: string;
      corrected_by: string;
    };
    expect(first.old_status).toBe("present");
    expect(first.new_status).toBe("present");
    expect(first.old_marks).toBe("20.00");
    expect(first.new_marks).toBe("100.00");
    expect(first.corrected_by).toBe(adminUserId);

    const audit = await fx.ownerRun(
      { schoolId, userId: adminUserId },
      `SELECT summary FROM audit_logs
        WHERE school_id = $1 AND action = 'result.corrected'
        ORDER BY created_at`,
      [schoolId],
    );
    expect(audit.rows).toHaveLength(2);
    const summary = audit.rows[0]?.summary as {
      oldMarks: string;
      newMarks: string;
      examId: string;
    };
    expect(summary.examId).toBe(examId);
    expect(summary.oldMarks).toBe("20.00");
    expect(summary.newMarks).toBe("100.00");
  });

  it("rejects a stale mark version with 409 (optimistic concurrency)", async () => {
    const res = await fx.postWithCsrf(
      sid,
      `/api/v1/exams/${examId}/results/${studentIds[1]}/corrections`,
      {
        examSubjectId: mathExam,
        status: "present",
        marksObtained: "95",
        reason: "Late correction attempt",
        version: 1,
      },
    );
    expect(res.status).toBe(409);
  });

  it("supports correcting an absent subject back to present", async () => {
    // Mark student 1 physics absent first (a valid correction), then present.
    const absent = await fx.postWithCsrf(
      sid,
      `/api/v1/exams/${examId}/results/${studentIds[0]}/corrections`,
      {
        examSubjectId: physicsExam,
        status: "absent",
        reason: "Student missed the exam (recorded as absent)",
      },
    );
    expect(absent.status).toBe(200);
    const absentBody = data<CorrectResultResponse>(absent);
    expect(absentBody.result.isPass).toBe(false);
    expect(absentBody.result.totalMarks).toBe("85.00");

    const back = await fx.postWithCsrf(
      sid,
      `/api/v1/exams/${examId}/results/${studentIds[0]}/corrections`,
      {
        examSubjectId: physicsExam,
        status: "present",
        marksObtained: "90",
        reason: "Attendance sheet confirmed the student was present",
      },
    );
    expect(back.status).toBe(200);
    expect(data<CorrectResultResponse>(back).result.totalMarks).toBe("175.00");
    expect(data<CorrectResultResponse>(back).result.isPass).toBe(true);
  });

  it("keeps a direct marks edit after publish impossible and forbids non-admins", async () => {
    const grid = await fx.authed(
      request(fx.app.getHttpServer()).get(`/api/v1/exams/${examId}/marks`),
      sid,
    );
    const item = data<MarksGrid>(grid).marks[0];
    const direct = await fx.sendWithCsrf(
      "put",
      sid,
      `/api/v1/exams/${examId}/marks`,
      {
        rows: [
          {
            examSubjectId: item?.examSubjectId,
            studentId: item?.studentId,
            status: "present",
            marksObtained: "10",
            version: item?.version,
          },
        ],
      },
    );
    expect(direct.status).toBe(409);

    // A teacher lacks results.correct → 403.
    const teacher = await fx.registerPlainUser("p11-corr-teacher");
    await fx.ownerRun(
      { schoolId, userId: adminUserId },
      `INSERT INTO school_memberships (school_id, user_id, role, status)
       VALUES ($1, $2, 'teacher', 'active')`,
      [schoolId, teacher.userId],
    );
    const switched = await fx.postWithCsrf(
      teacher.sid,
      "/api/v1/auth/active-school",
      { schoolId },
    );
    expect(switched.status).toBe(200);
    const forbidden = await fx.postWithCsrf(
      teacher.sid,
      `/api/v1/exams/${examId}/results/${studentIds[0]}/corrections`,
      {
        examSubjectId: physicsExam,
        status: "present",
        marksObtained: "10",
        reason: "Teacher should not correct results",
      },
    );
    expect(forbidden.status).toBe(403);

    // Another tenant sees 404 for the exam result.
    const other = await fx.registerAdmin("p11-corr-other");
    const foreign = await fx.postWithCsrf(
      other.sid,
      `/api/v1/exams/${examId}/results/${studentIds[0]}/corrections`,
      {
        examSubjectId: physicsExam,
        status: "present",
        marksObtained: "10",
        reason: "Cross tenant correction attempt",
      },
    );
    expect(foreign.status).toBe(404);
  });
});
