import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  Exam,
  GradingScale,
  MarksGrid,
  Student,
  SuccessEnvelope,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P11-04 integration: deterministic result calculation, preview, publish and
// the scale snapshot. Marks are entered through the real API; the calculated
// rows are read from the database (the results list API is P11-06).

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
let scaleId = "";
let mathSubjectId = "";
let physicsSubjectId = "";
const studentIds: string[] = [];

interface ResultRowRecord {
  student_id: string;
  total_marks: string;
  percentage: string;
  grade_label: string;
  grade_point: string;
  is_pass: boolean;
  rank: number | null;
  published_at: Date | null;
  scale_snapshot: unknown;
}

async function resultsOf(): Promise<ResultRowRecord[]> {
  const rows = await fx.ownerRun(
    { schoolId, userId: adminUserId },
    `SELECT student_id, total_marks::text AS total_marks, percentage::text AS percentage,
            grade_label, grade_point::text AS grade_point, is_pass, rank, published_at, scale_snapshot
       FROM exam_results WHERE exam_id = $1 ORDER BY rank, student_id`,
    [examId],
  );
  return rows.rows as ResultRowRecord[];
}

beforeAll(async () => {
  const admin = await fx.registerAdmin("p11-results");
  sid = admin.sid;
  adminUserId = admin.userId;
  schoolId = admin.schoolId;

  const year = await fx.postWithCsrf(sid, "/api/v1/academic-years", {
    name: "Year Results",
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
    name: "Class 10",
    code: "C10R",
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
    code: "MR",
  });
  mathSubjectId = data<{ id: string }>(math).id;
  const physics = await fx.postWithCsrf(sid, "/api/v1/subjects", {
    name: "Physics",
    code: "PR",
  });
  physicsSubjectId = data<{ id: string }>(physics).id;

  for (let index = 0; index < 3; index += 1) {
    const created = await fx.postWithCsrf(sid, "/api/v1/students", {
      fullName: `Result Student ${index + 1}`,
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
    name: "Results Scale",
    isDefault: true,
    bands: BANDS,
  });
  scaleId = data<GradingScale>(scale).id;

  const exam = await fx.postWithCsrf(sid, "/api/v1/exams", {
    academicYearId: yearId,
    classId,
    name: "Final Exam",
    gradingScaleId: scaleId,
    startsOn: "2026-11-01",
    endsOn: "2026-11-10",
    subjects: [
      { subjectId: mathSubjectId, maxMarks: "100", passMarks: "33" },
      { subjectId: physicsSubjectId, maxMarks: "100", passMarks: "33" },
    ],
  });
  expect(exam.status).toBe(201);
  examId = data<Exam>(exam).id;

  const opened = await fx.postWithCsrf(sid, `/api/v1/exams/${examId}/status`, {
    status: "marks_entry",
  });
  expect(opened.status).toBe(200);

  const grid = await fx.authed(
    request(fx.app.getHttpServer()).get(`/api/v1/exams/${examId}/marks`),
    sid,
  );
  const marksGrid = data<MarksGrid>(grid);
  const mathExam = marksGrid.subjects.find(
    (subject) => subject.subjectId === mathSubjectId,
  )?.id;
  const physicsExam = marksGrid.subjects.find(
    (subject) => subject.subjectId === physicsSubjectId,
  )?.id;
  expect(mathExam).toBeDefined();
  expect(physicsExam).toBeDefined();

  // Student 1: 85 + 90 = 175/200 = 87.50 (A+), Student 2: 50 + 20 = 70/200 = 35.00 (D,
  // but physics below pass marks → fail). Student 3 has no marks → no result.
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
});

describe("P11-04: result preview calculation", () => {
  it("calculates deterministic results, grades, ranks and freezes the scale snapshot", async () => {
    const preview = await fx.postWithCsrf(
      sid,
      `/api/v1/exams/${examId}/status`,
      {
        status: "preview",
      },
    );
    expect(preview.status).toBe(200);
    expect(data<Exam>(preview).status).toBe("preview");

    const rows = await resultsOf();
    expect(rows).toHaveLength(2);

    const top = rows.find((row) => row.student_id === studentIds[0]);
    expect(top?.total_marks).toBe("175.00");
    expect(top?.percentage).toBe("87.50");
    expect(top?.grade_label).toBe("A+");
    expect(top?.grade_point).toBe("5.00");
    expect(top?.is_pass).toBe(true);
    expect(top?.rank).toBe(1);
    expect(top?.published_at).toBeNull();

    const second = rows.find((row) => row.student_id === studentIds[1]);
    expect(second?.total_marks).toBe("70.00");
    expect(second?.percentage).toBe("35.00");
    expect(second?.grade_label).toBe("D");
    expect(second?.grade_point).toBe("1.00");
    expect(second?.is_pass).toBe(false);
    expect(second?.rank).toBe(2);

    // The snapshot holds every band used, so later scale edits cannot change
    // the published result.
    const snapshot = top?.scale_snapshot as Array<{
      gradeLabel: string;
      minPercent: string;
      maxPercent: string;
    }>;
    expect(snapshot).toHaveLength(7);
    expect(snapshot.map((band) => band.gradeLabel)).toContain("A+");
    const topBand = snapshot.find((band) => band.gradeLabel === "A+");
    expect(topBand?.minPercent).toBe("80.00");
    expect(topBand?.maxPercent).toBe("100.00");
  });

  it("is deterministic: re-running the preview produces the same rows", async () => {
    const before = await resultsOf();
    const reopen = await fx.postWithCsrf(
      sid,
      `/api/v1/exams/${examId}/status`,
      {
        status: "marks_entry",
      },
    );
    expect(reopen.status).toBe(200);
    const again = await fx.postWithCsrf(sid, `/api/v1/exams/${examId}/status`, {
      status: "preview",
    });
    expect(again.status).toBe(200);
    const after = await resultsOf();
    expect(
      after.map((row) => ({
        studentId: row.student_id,
        total: row.total_marks,
        percentage: row.percentage,
        grade: row.grade_label,
        point: row.grade_point,
        isPass: row.is_pass,
        rank: row.rank,
      })),
    ).toEqual(
      before.map((row) => ({
        studentId: row.student_id,
        total: row.total_marks,
        percentage: row.percentage,
        grade: row.grade_label,
        point: row.grade_point,
        isPass: row.is_pass,
        rank: row.rank,
      })),
    );
  });
});

describe("P11-04: publish", () => {
  it("publishes the preview results and stamps publishedAt on exam + results", async () => {
    const publish = await fx.postWithCsrf(
      sid,
      `/api/v1/exams/${examId}/status`,
      {
        status: "published",
      },
    );
    expect(publish.status).toBe(200);
    const exam = data<Exam>(publish);
    expect(exam.status).toBe("published");
    expect(exam.publishedAt).not.toBeNull();
    expect(exam.publishedByName).not.toBeNull();

    const rows = await resultsOf();
    expect(rows.every((row) => row.published_at !== null)).toBe(true);

    const audit = await fx.ownerRun(
      { schoolId, userId: adminUserId },
      `SELECT summary FROM audit_logs
        WHERE school_id = $1 AND action = 'exam.published' AND target_id = $2
        ORDER BY created_at DESC LIMIT 1`,
      [schoolId, examId],
    );
    expect(audit.rows).toHaveLength(1);
    expect(
      (audit.rows[0]?.summary as { resultCount: number }).resultCount,
    ).toBe(2);
  });

  it("locks marks entry after publishing (direct PUT answers 409)", async () => {
    const grid = await fx.authed(
      request(fx.app.getHttpServer()).get(`/api/v1/exams/${examId}/marks`),
      sid,
    );
    const item = data<MarksGrid>(grid).marks[0];
    expect(item).toBeDefined();
    const blocked = await fx.sendWithCsrf(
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
    expect(blocked.status).toBe(409);
  });

  it("keeps published results intact when the grading scale is edited afterwards", async () => {
    const before = await resultsOf();
    const scales = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/grading-scales"),
      sid,
    );
    const scale = data<{ items: GradingScale[] }>(scales).items.find(
      (item) => item.id === scaleId,
    );
    expect(scale).toBeDefined();
    const changed = await fx.sendWithCsrf(
      "patch",
      sid,
      `/api/v1/grading-scales/${scaleId}`,
      {
        version: scale?.version,
        bands: [
          {
            minPercent: "0",
            maxPercent: "100",
            gradeLabel: "Z",
            gradePoint: "1.00",
            isPass: true,
          },
        ],
      },
    );
    expect(changed.status).toBe(200);

    const after = await resultsOf();
    expect(after.map((row) => row.grade_label)).toEqual(
      before.map((row) => row.grade_label),
    );
    expect(after.map((row) => row.percentage)).toEqual(
      before.map((row) => row.percentage),
    );
  });
});
