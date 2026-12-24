import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  Exam,
  GradingScale,
  MarksGrid,
  ResultList,
  Student,
  SuccessEnvelope,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P11-06 integration: the paginated results list API — filters (exam, year,
// class, section, subject, published), search, sort, pagination, teacher
// scope and permissions.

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
let examId = "";
let yearId = "";
let classId = "";
let sectionId = "";
let mathId = "";
const studentIds: string[] = [];
let teacherSid = "";

async function listResults(
  query: string,
  asSid: string = sid,
): Promise<ResultList> {
  const res = await fx.authed(
    request(fx.app.getHttpServer()).get(`/api/v1/results${query}`),
    asSid,
  );
  expect(res.status).toBe(200);
  return data<ResultList>(res);
}

beforeAll(async () => {
  const admin = await fx.registerAdmin("p11-results-list");
  sid = admin.sid;
  adminUserId = admin.userId;
  schoolId = admin.schoolId;

  const year = await fx.postWithCsrf(sid, "/api/v1/academic-years", {
    name: "Year Results List",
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
    name: "Class 12",
    code: "C12",
  });
  classId = data<{ id: string }>(klass).id;
  const section = await fx.postWithCsrf(sid, "/api/v1/sections", {
    classId,
    name: "A",
    capacity: 40,
  });
  sectionId = data<{ id: string }>(section).id;
  const math = await fx.postWithCsrf(sid, "/api/v1/subjects", {
    name: "Mathematics",
    code: "ML",
  });
  mathId = data<{ id: string }>(math).id;

  const names = ["Ayesha Rahman", "Bashir Khan", "Chandni Das"];
  for (let index = 0; index < names.length; index += 1) {
    const created = await fx.postWithCsrf(sid, "/api/v1/students", {
      fullName: names[index],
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
    name: "List Scale",
    isDefault: true,
    bands: BANDS,
  });
  const scaleId = data<GradingScale>(scale).id;

  const exam = await fx.postWithCsrf(sid, "/api/v1/exams", {
    academicYearId: yearId,
    classId,
    name: "List Exam",
    gradingScaleId: scaleId,
    startsOn: "2026-11-01",
    endsOn: "2026-11-10",
    subjects: [{ subjectId: mathId, maxMarks: "100", passMarks: "33" }],
  });
  examId = data<Exam>(exam).id;
  await fx.postWithCsrf(sid, `/api/v1/exams/${examId}/status`, {
    status: "marks_entry",
  });

  const grid = await fx.authed(
    request(fx.app.getHttpServer()).get(`/api/v1/exams/${examId}/marks`),
    sid,
  );
  const mathExam = data<MarksGrid>(grid).subjects[0]?.id;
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
          marksObtained: "90",
        },
        {
          examSubjectId: mathExam,
          studentId: studentIds[1],
          status: "present",
          marksObtained: "50",
        },
        {
          examSubjectId: mathExam,
          studentId: studentIds[2],
          status: "present",
          marksObtained: "20",
        },
      ],
    },
  );
  expect(saved.status).toBe(200);
  await fx.postWithCsrf(sid, `/api/v1/exams/${examId}/status`, {
    status: "preview",
  });

  // A linked teacher assigned to this class.
  const teacher = await fx.registerPlainUser("p11-list-teacher");
  teacherSid = teacher.sid;
  await fx.ownerRun(
    { schoolId, userId: adminUserId },
    `INSERT INTO school_memberships (school_id, user_id, role, status)
     VALUES ($1, $2, 'teacher', 'active')`,
    [schoolId, teacher.userId],
  );
  const switched = await fx.postWithCsrf(
    teacherSid,
    "/api/v1/auth/active-school",
    { schoolId },
  );
  expect(switched.status).toBe(200);
  const profile = await fx.postWithCsrf(sid, "/api/v1/teachers", {
    employeeCode: "EMP-2001",
    fullName: "List Teacher",
    userId: teacher.userId,
  });
  expect(profile.status).toBe(201);
  await fx.postWithCsrf(
    sid,
    `/api/v1/teachers/${data<{ id: string }>(profile).id}/assignments`,
    { academicYearId: yearId, classId, sectionId },
  );
});

describe("P11-06: results list API", () => {
  it("returns the preview results paginated, sorted by percentage desc", async () => {
    const page = await listResults("?examId=" + examId);
    expect(page.totalItems).toBe(3);
    expect(page.totalPages).toBe(1);
    expect(page.items.map((item) => item.percentage)).toEqual([
      "90.00",
      "50.00",
      "20.00",
    ]);
    const top = page.items[0];
    expect(top?.studentName).toBe("Ayesha Rahman");
    expect(top?.gradeLabel).toBe("A");
    expect(top?.isPass).toBe(true);
    expect(top?.rank).toBe(1);
    expect(top?.examName).toBe("List Exam");
    expect(top?.sectionName).toBe("A");
    expect(top?.publishedAt).toBeNull();
  });

  it("filters by published, class, section, subject and search", async () => {
    const preview = await listResults(
      `?examId=${examId}&published=false&classId=${classId}&sectionId=${sectionId}&subjectId=${mathId}`,
    );
    expect(preview.totalItems).toBe(3);

    const published = await listResults(`?examId=${examId}&published=true`);
    expect(published.totalItems).toBe(0);

    const search = await listResults(`?examId=${examId}&search=bashir`);
    expect(search.totalItems).toBe(1);
    expect(search.items[0]?.studentName).toBe("Bashir Khan");

    const byYear = await listResults(`?academicYearId=${yearId}`);
    expect(byYear.totalItems).toBe(3);
  });

  it("supports sorting and page size limits", async () => {
    const asc = await listResults(
      `?examId=${examId}&sortBy=percentage&sortOrder=asc&pageSize=10`,
    );
    expect(asc.items.map((item) => item.percentage)).toEqual([
      "20.00",
      "50.00",
      "90.00",
    ]);
    expect(asc.pageSize).toBe(10);

    const byName = await listResults(
      `?examId=${examId}&sortBy=studentName&sortOrder=asc`,
    );
    expect(byName.items.map((item) => item.studentName)).toEqual([
      "Ayesha Rahman",
      "Bashir Khan",
      "Chandni Das",
    ]);

    const secondPage = await listResults(
      `?examId=${examId}&page=2&pageSize=10`,
    );
    expect(secondPage.items).toHaveLength(0);
    expect(secondPage.totalItems).toBe(3);
  });

  it("rejects an invalid page size and an unknown sort field", async () => {
    const badPageSize = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/results?pageSize=7"),
      sid,
    );
    expect(badPageSize.status).toBe(422);
    const badSort = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/results?sortBy=password"),
      sid,
    );
    expect(badSort.status).toBe(422);
  });

  it("scopes the list to the teacher's assigned classes", async () => {
    const allowed = await listResults(`?examId=${examId}`, teacherSid);
    expect(allowed.totalItems).toBe(3);

    const unassigned = await fx.registerPlainUser("p11-list-unassigned");
    await fx.ownerRun(
      { schoolId, userId: adminUserId },
      `INSERT INTO school_memberships (school_id, user_id, role, status)
       VALUES ($1, $2, 'teacher', 'active')`,
      [schoolId, unassigned.userId],
    );
    await fx.postWithCsrf(unassigned.sid, "/api/v1/auth/active-school", {
      schoolId,
    });
    const empty = await listResults(`?examId=${examId}`, unassigned.sid);
    expect(empty.totalItems).toBe(0);
  });

  it("denies roles without marks.enter and isolates other tenants", async () => {
    const accountant = await fx.registerPlainUser("p11-list-accountant");
    await fx.ownerRun(
      { schoolId, userId: adminUserId },
      `INSERT INTO school_memberships (school_id, user_id, role, status)
       VALUES ($1, $2, 'accountant', 'active')`,
      [schoolId, accountant.userId],
    );
    await fx.postWithCsrf(accountant.sid, "/api/v1/auth/active-school", {
      schoolId,
    });
    const denied = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/results"),
      accountant.sid,
    );
    expect(denied.status).toBe(403);

    const other = await fx.registerAdmin("p11-list-other");
    const foreign = await listResults("", other.sid);
    expect(foreign.totalItems).toBe(0);
  });
});
