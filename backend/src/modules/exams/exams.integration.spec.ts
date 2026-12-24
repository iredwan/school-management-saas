import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  Exam,
  ExamList,
  GradingScale,
  GradingScaleList,
  SuccessEnvelope,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P11-02 integration: grading-scale management (bands, overlap rejection,
// single default, optimistic version) and exam CRUD + the status machine
// (illegal transitions rejected, published is terminal), permissions and the
// audit trail.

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

interface Structure {
  yearId: string;
  classId: string;
  subjectAId: string;
  subjectBId: string;
}

async function createStructure(sid: string, label: string): Promise<Structure> {
  const year = await fx.postWithCsrf(sid, "/api/v1/academic-years", {
    name: `Year ${label}`,
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
  });
  const klass = await fx.postWithCsrf(sid, "/api/v1/classes", {
    name: `Class 9 ${label}`,
    code: `C9${label}`,
  });
  const subjectA = await fx.postWithCsrf(sid, "/api/v1/subjects", {
    name: `Mathematics ${label}`,
    code: `MA${label}`,
  });
  const subjectB = await fx.postWithCsrf(sid, "/api/v1/subjects", {
    name: `Physics ${label}`,
    code: `PH${label}`,
  });
  return {
    yearId: data<{ id: string }>(year).id,
    classId: data<{ id: string }>(klass).id,
    subjectAId: data<{ id: string }>(subjectA).id,
    subjectBId: data<{ id: string }>(subjectB).id,
  };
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
    minPercent: "60",
    maxPercent: "79.99",
    gradeLabel: "A",
    gradePoint: "4.00",
    isPass: true,
  },
  {
    minPercent: "40",
    maxPercent: "59.99",
    gradeLabel: "B",
    gradePoint: "3.00",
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
let structure: Structure;
let scaleId = "";
let examId = "";

beforeAll(async () => {
  const admin = await fx.registerAdmin("p11-exams");
  sid = admin.sid;
  adminUserId = admin.userId;
  schoolId = admin.schoolId;
  structure = await createStructure(sid, "P11");

  const scale = await fx.postWithCsrf(sid, "/api/v1/grading-scales", {
    name: "School Scale",
    bands: BANDS,
  });
  expect(scale.status).toBe(201);
  scaleId = data<GradingScale>(scale).id;

  const exam = await fx.postWithCsrf(sid, "/api/v1/exams", {
    academicYearId: structure.yearId,
    classId: structure.classId,
    name: "Half Yearly",
    gradingScaleId: scaleId,
    startsOn: "2026-06-01",
    endsOn: "2026-06-10",
    subjects: [
      { subjectId: structure.subjectAId, maxMarks: "100", passMarks: "33" },
      { subjectId: structure.subjectBId, maxMarks: "75", passMarks: "25" },
    ],
  });
  expect(exam.status).toBe(201);
  examId = data<Exam>(exam).id;
});

describe("P11-02: grading-scale management", () => {
  it("registers the school with the default grading scale (P11-01 sign-up hook)", async () => {
    const res = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/grading-scales"),
      sid,
    );
    expect(res.status).toBe(200);
    const list = data<GradingScaleList>(res);
    const schoolDefault = list.items.find((item) => item.isDefault);
    expect(schoolDefault?.name).toBe("Default Grading Scale");
    expect(schoolDefault?.bands).toHaveLength(7);
    expect(schoolDefault?.bands.map((band) => band.gradeLabel)).toEqual([
      "F",
      "D",
      "C",
      "B",
      "A-",
      "A",
      "A+",
    ]);
  });

  it("creates a scale with bands (not default when the school already has one)", async () => {
    const res = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/grading-scales"),
      sid,
    );
    expect(res.status).toBe(200);
    const list = data<GradingScaleList>(res);
    const created = list.items.find((item) => item.id === scaleId);
    expect(created).toBeDefined();
    expect(created?.isDefault).toBe(false);
    expect(created?.bands).toHaveLength(4);
    expect(created?.bands[0]?.gradeLabel).toBe("F");
    expect(created?.bands[0]?.minPercent).toBe("0.00");
  });

  it("rejects overlapping bands with 422 and a field error", async () => {
    const res = await fx.postWithCsrf(sid, "/api/v1/grading-scales", {
      name: "Broken Scale",
      bands: [
        {
          minPercent: "0",
          maxPercent: "50",
          gradeLabel: "A",
          gradePoint: "4",
          isPass: true,
        },
        {
          minPercent: "49",
          maxPercent: "100",
          gradeLabel: "B",
          gradePoint: "3",
          isPass: true,
        },
      ],
    });
    expect(res.status).toBe(422);
    const body = res.body as {
      error: { code: string; fieldErrors?: Record<string, string> };
    };
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.fieldErrors?.bands).toBeDefined();
  });

  it("rejects a duplicate scale name with 422", async () => {
    const res = await fx.postWithCsrf(sid, "/api/v1/grading-scales", {
      name: "School Scale",
      bands: BANDS,
    });
    expect(res.status).toBe(422);
  });

  it("moves the default flag when another scale is made default (single default)", async () => {
    const created = await fx.postWithCsrf(sid, "/api/v1/grading-scales", {
      name: "Strict Scale",
      isDefault: true,
      bands: BANDS,
    });
    expect(created.status).toBe(201);
    const newScale = data<GradingScale>(created);
    expect(newScale.isDefault).toBe(true);

    const list = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/grading-scales"),
      sid,
    );
    const items = data<GradingScaleList>(list).items;
    expect(items.filter((item) => item.isDefault)).toHaveLength(1);
    expect(items.find((item) => item.id === newScale.id)?.isDefault).toBe(true);
    expect(items.find((item) => item.id === scaleId)?.isDefault).toBe(false);
    // The registration default is no longer the default.
    expect(
      items.find((item) => item.name === "Default Grading Scale")?.isDefault,
    ).toBe(false);
  });

  it("enforces optimistic locking on scale updates", async () => {
    const current = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/grading-scales"),
      sid,
    );
    const scale = data<GradingScaleList>(current).items.find(
      (item) => item.id === scaleId,
    );
    expect(scale).toBeDefined();
    const ok = await fx.sendWithCsrf(
      "patch",
      sid,
      `/api/v1/grading-scales/${scaleId}`,
      { name: "School Scale v2", version: scale?.version },
    );
    expect(ok.status).toBe(200);
    const stale = await fx.sendWithCsrf(
      "patch",
      sid,
      `/api/v1/grading-scales/${scaleId}`,
      { name: "School Scale v3", version: scale?.version },
    );
    expect(stale.status).toBe(409);
  });
});

describe("P11-02: exam CRUD", () => {
  it("creates an exam with subjects, reads it back and lists with filters", async () => {
    const detail = await fx.authed(
      request(fx.app.getHttpServer()).get(`/api/v1/exams/${examId}`),
      sid,
    );
    expect(detail.status).toBe(200);
    const exam = data<Exam>(detail);
    expect(exam.status).toBe("draft");
    expect(exam.academicYearId).toBe(structure.yearId);
    expect(exam.subjects).toHaveLength(2);
    expect(exam.subjects[0]?.maxMarks).toBe("100.00");

    const list = await fx.authed(
      request(fx.app.getHttpServer()).get(
        `/api/v1/exams?academicYearId=${structure.yearId}&classId=${structure.classId}&status=draft`,
      ),
      sid,
    );
    expect(list.status).toBe(200);
    const page = data<ExamList>(list);
    expect(page.totalItems).toBe(1);
    expect(page.items[0]?.id).toBe(examId);

    const empty = await fx.authed(
      request(fx.app.getHttpServer()).get(`/api/v1/exams?status=published`),
      sid,
    );
    expect(data<ExamList>(empty).totalItems).toBe(0);
  });

  it("rejects an empty subject list and a duplicate exam name", async () => {
    const noSubjects = await fx.postWithCsrf(sid, "/api/v1/exams", {
      academicYearId: structure.yearId,
      classId: structure.classId,
      name: "No Subjects",
      gradingScaleId: scaleId,
      startsOn: "2026-06-01",
      endsOn: "2026-06-10",
      subjects: [],
    });
    expect(noSubjects.status).toBe(422);

    const duplicate = await fx.postWithCsrf(sid, "/api/v1/exams", {
      academicYearId: structure.yearId,
      classId: structure.classId,
      name: "Half Yearly",
      gradingScaleId: scaleId,
      startsOn: "2026-06-01",
      endsOn: "2026-06-10",
      subjects: [
        { subjectId: structure.subjectAId, maxMarks: "100", passMarks: "33" },
      ],
    });
    expect(duplicate.status).toBe(422);
  });

  it("updates a draft exam (optimistic version) and rejects a stale version", async () => {
    const detail = await fx.authed(
      request(fx.app.getHttpServer()).get(`/api/v1/exams/${examId}`),
      sid,
    );
    const version = data<Exam>(detail).version;
    const ok = await fx.sendWithCsrf("patch", sid, `/api/v1/exams/${examId}`, {
      name: "Half Yearly 2026",
      version,
    });
    expect(ok.status).toBe(200);
    expect(data<Exam>(ok).name).toBe("Half Yearly 2026");

    const stale = await fx.sendWithCsrf(
      "patch",
      sid,
      `/api/v1/exams/${examId}`,
      {
        name: "Stale",
        version,
      },
    );
    expect(stale.status).toBe(409);
  });
});

describe("P11-02: exam status machine", () => {
  it("rejects illegal transitions and allows the documented path", async () => {
    // draft → preview is illegal (must open marks entry first)
    const skip = await fx.postWithCsrf(sid, `/api/v1/exams/${examId}/status`, {
      status: "preview",
    });
    expect(skip.status).toBe(409);

    // draft → marks_entry ok
    const open = await fx.postWithCsrf(sid, `/api/v1/exams/${examId}/status`, {
      status: "marks_entry",
    });
    expect(open.status).toBe(200);
    expect(data<Exam>(open).status).toBe("marks_entry");

    // the exam is no longer editable in draft-only terms
    const edit = await fx.sendWithCsrf(
      "patch",
      sid,
      `/api/v1/exams/${examId}`,
      {
        name: "Not allowed",
        version: data<Exam>(open).version,
      },
    );
    expect(edit.status).toBe(409);

    // marks_entry → preview ok, preview → marks_entry ok (reopen), then publish
    const preview = await fx.postWithCsrf(
      sid,
      `/api/v1/exams/${examId}/status`,
      {
        status: "preview",
      },
    );
    expect(preview.status).toBe(200);
    const reopen = await fx.postWithCsrf(
      sid,
      `/api/v1/exams/${examId}/status`,
      {
        status: "marks_entry",
      },
    );
    expect(reopen.status).toBe(200);
    const previewAgain = await fx.postWithCsrf(
      sid,
      `/api/v1/exams/${examId}/status`,
      { status: "preview" },
    );
    expect(previewAgain.status).toBe(200);
    const publish = await fx.postWithCsrf(
      sid,
      `/api/v1/exams/${examId}/status`,
      {
        status: "published",
      },
    );
    expect(publish.status).toBe(200);
    const published = data<Exam>(publish);
    expect(published.status).toBe("published");
    expect(published.publishedAt).not.toBeNull();
    expect(published.publishedByName).not.toBeNull();

    // published is terminal
    for (const target of ["marks_entry", "preview", "published"]) {
      const locked = await fx.postWithCsrf(
        sid,
        `/api/v1/exams/${examId}/status`,
        { status: target },
      );
      expect(locked.status, `published → ${target}`).toBe(409);
    }
  });
});

describe("P11-02: permissions, tenant isolation and audit", () => {
  it("forbids non-admin roles from exam management", async () => {
    const teacher = await fx.registerPlainUser("p11-teacher");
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

    const list = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/exams"),
      teacher.sid,
    );
    expect(list.status).toBe(403);
    const create = await fx.postWithCsrf(teacher.sid, "/api/v1/exams", {
      academicYearId: structure.yearId,
      classId: structure.classId,
      name: "Teacher exam",
      gradingScaleId: scaleId,
      startsOn: "2026-06-01",
      endsOn: "2026-06-10",
      subjects: [
        { subjectId: structure.subjectAId, maxMarks: "100", passMarks: "33" },
      ],
    });
    expect(create.status).toBe(403);
  });

  it("returns 404 for another tenant's exam and grading scale", async () => {
    const other = await fx.registerAdmin("p11-other");
    const otherStructure = await createStructure(other.sid, "Other");

    const foreignExam = await fx.authed(
      request(fx.app.getHttpServer()).get(`/api/v1/exams/${examId}`),
      other.sid,
    );
    expect(foreignExam.status).toBe(404);

    // The other school cannot use this school's grading scale either.
    const create = await fx.postWithCsrf(other.sid, "/api/v1/exams", {
      academicYearId: otherStructure.yearId,
      classId: otherStructure.classId,
      name: "Cross tenant scale",
      gradingScaleId: scaleId,
      startsOn: "2026-06-01",
      endsOn: "2026-06-10",
      subjects: [
        {
          subjectId: otherStructure.subjectAId,
          maxMarks: "100",
          passMarks: "33",
        },
      ],
    });
    expect(create.status).toBe(422);

    const foreignScale = await fx.sendWithCsrf(
      "patch",
      other.sid,
      `/api/v1/grading-scales/${scaleId}`,
      { name: "Hijack", version: 1 },
    );
    expect(foreignScale.status).toBe(404);
  });

  it("audits exam and grading-scale mutations", async () => {
    const rows = await fx.ownerRun(
      { schoolId, userId: adminUserId },
      `SELECT action FROM audit_logs
       WHERE school_id = $1 AND action IN
         ('grading_scale.created', 'grading_scale.updated', 'exam.created',
          'exam.updated', 'exam.status_changed', 'exam.published')
       ORDER BY created_at`,
      [schoolId],
    );
    const actions = rows.rows.map((row) => row.action as string);
    expect(actions).toContain("grading_scale.created");
    expect(actions).toContain("grading_scale.updated");
    expect(actions).toContain("exam.created");
    expect(actions).toContain("exam.updated");
    expect(actions).toContain("exam.status_changed");
    expect(actions).toContain("exam.published");
  });
});
