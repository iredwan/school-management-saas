import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  Exam,
  GradingScale,
  MarksGrid,
  SaveMarksResult,
  Student,
  SuccessEnvelope,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P11-03 integration: marks entry — the grid payload (exam + subjects +
// roster + marks), bulk row saves with optimistic versioning, absent/withheld
// statuses, max-mark rejection, and the teacher assignment scope (a teacher
// only sees/edits the subjects they teach; 403 outside the scope).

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

let sid = "";
let adminUserId = "";
let schoolId = "";
let yearId = "";
let classId = "";
let sectionId = "";
let subjectAId = "";
let subjectBId = "";
let examId = "";
let subjectAExamId = "";
let subjectBExamId = "";
const students: Array<{ id: string; enrollmentId: string }> = [];

let teacherSid = "";
let teacherUserId = "";

async function setExamStatus(id: string, status: string): Promise<void> {
  const res = await fx.postWithCsrf(sid, `/api/v1/exams/${id}/status`, {
    status,
  });
  expect(res.status).toBe(200);
}

beforeAll(async () => {
  const admin = await fx.registerAdmin("p11-marks");
  sid = admin.sid;
  adminUserId = admin.userId;
  schoolId = admin.schoolId;

  const year = await fx.postWithCsrf(sid, "/api/v1/academic-years", {
    name: "Year Marks",
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
  });
  yearId = data<{ id: string }>(year).id;
  await fx.postWithCsrf(
    sid,
    `/api/v1/academic-years/${yearId}/set-current`,
    {},
  );

  const klass = await fx.postWithCsrf(sid, "/api/v1/classes", {
    name: "Class 10",
    code: "C10",
  });
  classId = data<{ id: string }>(klass).id;
  const section = await fx.postWithCsrf(sid, "/api/v1/sections", {
    classId,
    name: "A",
    capacity: 40,
  });
  sectionId = data<{ id: string }>(section).id;
  const subjectA = await fx.postWithCsrf(sid, "/api/v1/subjects", {
    name: "Mathematics",
    code: "MATH10",
  });
  subjectAId = data<{ id: string }>(subjectA).id;
  const subjectB = await fx.postWithCsrf(sid, "/api/v1/subjects", {
    name: "Physics",
    code: "PHY10",
  });
  subjectBId = data<{ id: string }>(subjectB).id;

  for (let index = 0; index < 3; index += 1) {
    const created = await fx.postWithCsrf(sid, "/api/v1/students", {
      fullName: `Marks Student ${index + 1}`,
      enrollment: {
        academicYearId: yearId,
        classId,
        sectionId,
        rollNo: index + 1,
      },
    });
    expect(created.status).toBe(201);
    const student = data<Student>(created);
    students.push({
      id: student.id,
      enrollmentId: student.enrollment?.id ?? "",
    });
  }

  const scale = await fx.postWithCsrf(sid, "/api/v1/grading-scales", {
    name: "Marks Scale",
    isDefault: true,
    bands: BANDS,
  });
  subjectAExamId = "";
  const scaleId = data<GradingScale>(scale).id;

  const exam = await fx.postWithCsrf(sid, "/api/v1/exams", {
    academicYearId: yearId,
    classId,
    name: "Annual Exam",
    gradingScaleId: scaleId,
    startsOn: "2026-11-01",
    endsOn: "2026-11-10",
    subjects: [
      { subjectId: subjectAId, maxMarks: "100", passMarks: "33" },
      { subjectId: subjectBId, maxMarks: "75", passMarks: "25" },
    ],
  });
  expect(exam.status).toBe(201);
  const examRow = data<Exam>(exam);
  examId = examRow.id;
  subjectAExamId =
    examRow.subjects.find((subject) => subject.subjectId === subjectAId)?.id ??
    "";
  subjectBExamId =
    examRow.subjects.find((subject) => subject.subjectId === subjectBId)?.id ??
    "";

  // A linked teacher login, assigned only to Mathematics (subject A).
  const teacher = await fx.registerPlainUser("p11-marks-teacher");
  teacherSid = teacher.sid;
  teacherUserId = teacher.userId;
  await fx.ownerRun(
    { schoolId, userId: adminUserId },
    `INSERT INTO school_memberships (school_id, user_id, role, status)
     VALUES ($1, $2, 'teacher', 'active')`,
    [schoolId, teacherUserId],
  );
  const switched = await fx.postWithCsrf(
    teacherSid,
    "/api/v1/auth/active-school",
    { schoolId },
  );
  expect(switched.status).toBe(200);

  const teacherProfile = await fx.postWithCsrf(sid, "/api/v1/teachers", {
    employeeCode: "EMP-1001",
    fullName: "Marks Teacher",
    userId: teacherUserId,
  });
  expect(teacherProfile.status).toBe(201);
  const teacherId = data<{ id: string }>(teacherProfile).id;
  const assignment = await fx.postWithCsrf(
    sid,
    `/api/v1/teachers/${teacherId}/assignments`,
    { academicYearId: yearId, classId, sectionId, subjectId: subjectAId },
  );
  expect(assignment.status).toBe(200);
});

describe("P11-03: marks grid and row saves", () => {
  it("returns 409 before marks entry is open (draft exam)", async () => {
    const grid = await fx.authed(
      request(fx.app.getHttpServer()).get(`/api/v1/exams/${examId}/marks`),
      sid,
    );
    expect(grid.status).toBe(200);

    const save = await fx.sendWithCsrf(
      "put",
      sid,
      `/api/v1/exams/${examId}/marks`,
      {
        rows: [
          {
            examSubjectId: subjectAExamId,
            studentId: students[0]?.id,
            status: "present",
            marksObtained: "80",
          },
        ],
      },
    );
    expect(save.status).toBe(409);
  });

  it("builds the full grid for the School Admin once marks entry is open", async () => {
    await setExamStatus(examId, "marks_entry");
    const res = await fx.authed(
      request(fx.app.getHttpServer()).get(`/api/v1/exams/${examId}/marks`),
      sid,
    );
    expect(res.status).toBe(200);
    const grid = data<MarksGrid>(res);
    expect(grid.subjects.map((subject) => subject.subjectName).sort()).toEqual([
      "Mathematics",
      "Physics",
    ]);
    expect(grid.students).toHaveLength(3);
    expect(grid.students[0]?.rollNo).toBe(1);
    expect(grid.marks).toHaveLength(0);
  });

  it("saves present/absent/withheld rows and versions them", async () => {
    const first = await fx.sendWithCsrf(
      "put",
      sid,
      `/api/v1/exams/${examId}/marks`,
      {
        rows: [
          {
            examSubjectId: subjectAExamId,
            studentId: students[0]?.id,
            status: "present",
            marksObtained: "80",
          },
          {
            examSubjectId: subjectAExamId,
            studentId: students[1]?.id,
            status: "absent",
          },
          {
            examSubjectId: subjectAExamId,
            studentId: students[2]?.id,
            status: "present",
            marksObtained: "45.5",
          },
        ],
      },
    );
    expect(first.status).toBe(200);
    const saved = data<SaveMarksResult>(first).saved;
    expect(saved).toHaveLength(3);
    expect(saved.every((row) => row.version === 1)).toBe(true);
    const absentRow = saved.find((row) => row.studentId === students[1]?.id);
    expect(absentRow?.status).toBe("absent");
    expect(absentRow?.marksObtained).toBeNull();

    // A withheld row may be entered for another subject.
    const withheld = await fx.sendWithCsrf(
      "put",
      sid,
      `/api/v1/exams/${examId}/marks`,
      {
        rows: [
          {
            examSubjectId: subjectBExamId,
            studentId: students[0]?.id,
            status: "withheld",
          },
        ],
      },
    );
    expect(withheld.status).toBe(200);
    expect(data<SaveMarksResult>(withheld).saved[0]?.status).toBe("withheld");

    // Update an existing row with the version we read → version 2.
    const updated = await fx.sendWithCsrf(
      "put",
      sid,
      `/api/v1/exams/${examId}/marks`,
      {
        rows: [
          {
            examSubjectId: subjectAExamId,
            studentId: students[0]?.id,
            status: "present",
            marksObtained: "85",
            version: 1,
          },
        ],
      },
    );
    expect(updated.status).toBe(200);
    const updatedRow = data<SaveMarksResult>(updated).saved[0];
    expect(updatedRow?.marksObtained).toBe("85.00");
    expect(updatedRow?.version).toBe(2);

    const grid = await fx.authed(
      request(fx.app.getHttpServer()).get(`/api/v1/exams/${examId}/marks`),
      sid,
    );
    expect(data<MarksGrid>(grid).marks).toHaveLength(4);
  });

  it("rejects a stale version and a missing version on an existing row with 409", async () => {
    const stale = await fx.sendWithCsrf(
      "put",
      sid,
      `/api/v1/exams/${examId}/marks`,
      {
        rows: [
          {
            examSubjectId: subjectAExamId,
            studentId: students[0]?.id,
            status: "present",
            marksObtained: "90",
            version: 1,
          },
        ],
      },
    );
    expect(stale.status).toBe(409);

    const noVersion = await fx.sendWithCsrf(
      "put",
      sid,
      `/api/v1/exams/${examId}/marks`,
      {
        rows: [
          {
            examSubjectId: subjectAExamId,
            studentId: students[0]?.id,
            status: "present",
            marksObtained: "90",
          },
        ],
      },
    );
    expect(noVersion.status).toBe(409);
  });

  it("rejects marks above the subject maximum and unknown students with 422", async () => {
    const over = await fx.sendWithCsrf(
      "put",
      sid,
      `/api/v1/exams/${examId}/marks`,
      {
        rows: [
          {
            examSubjectId: subjectBExamId,
            studentId: students[1]?.id,
            status: "present",
            marksObtained: "76",
          },
        ],
      },
    );
    expect(over.status).toBe(422);
    const body = over.body as {
      error: { fieldErrors?: Record<string, string> };
    };
    expect(body.error.fieldErrors?.["rows.0.marksObtained"]).toContain("75.00");

    const unknownStudent = await fx.sendWithCsrf(
      "put",
      sid,
      `/api/v1/exams/${examId}/marks`,
      {
        rows: [
          {
            examSubjectId: subjectAExamId,
            studentId: "00000000-0000-7000-8000-000000000000",
            status: "present",
            marksObtained: "10",
          },
        ],
      },
    );
    expect(unknownStudent.status).toBe(422);
  });
});

describe("P11-03: teacher assignment scope", () => {
  it("limits the teacher's grid to their assigned subject only", async () => {
    const res = await fx.authed(
      request(fx.app.getHttpServer()).get(`/api/v1/exams/${examId}/marks`),
      teacherSid,
    );
    expect(res.status).toBe(200);
    const grid = data<MarksGrid>(res);
    expect(grid.subjects).toHaveLength(1);
    expect(grid.subjects[0]?.subjectName).toBe("Mathematics");
    expect(
      grid.marks.every((mark) => mark.examSubjectId === subjectAExamId),
    ).toBe(true);
  });

  it("forbids the teacher to write marks for an unassigned subject", async () => {
    const res = await fx.sendWithCsrf(
      "put",
      teacherSid,
      `/api/v1/exams/${examId}/marks`,
      {
        rows: [
          {
            examSubjectId: subjectBExamId,
            studentId: students[1]?.id,
            status: "present",
            marksObtained: "50",
          },
        ],
      },
    );
    expect(res.status).toBe(403);

    // ... while the assigned subject is allowed.
    const allowed = await fx.sendWithCsrf(
      "put",
      teacherSid,
      `/api/v1/exams/${examId}/marks`,
      {
        rows: [
          {
            examSubjectId: subjectAExamId,
            studentId: students[1]?.id,
            status: "present",
            marksObtained: "40",
            version: 1,
          },
        ],
      },
    );
    expect(allowed.status).toBe(200);
    expect(data<SaveMarksResult>(allowed).saved[0]?.marksObtained).toBe(
      "40.00",
    );
  });

  it("answers 403 when the teacher has no assignment for the exam's class", async () => {
    const unassigned = await fx.registerPlainUser("p11-unassigned-teacher");
    await fx.ownerRun(
      { schoolId, userId: adminUserId },
      `INSERT INTO school_memberships (school_id, user_id, role, status)
       VALUES ($1, $2, 'teacher', 'active')`,
      [schoolId, unassigned.userId],
    );
    const switched = await fx.postWithCsrf(
      unassigned.sid,
      "/api/v1/auth/active-school",
      { schoolId },
    );
    expect(switched.status).toBe(200);

    const res = await fx.authed(
      request(fx.app.getHttpServer()).get(`/api/v1/exams/${examId}/marks`),
      unassigned.sid,
    );
    expect(res.status).toBe(403);
  });

  it("answers 404 for another tenant's marks grid", async () => {
    const other = await fx.registerAdmin("p11-marks-other");
    const res = await fx.authed(
      request(fx.app.getHttpServer()).get(`/api/v1/exams/${examId}/marks`),
      other.sid,
    );
    expect(res.status).toBe(404);
  });
});
