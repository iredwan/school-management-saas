import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// P11-01 integration tests: real PostgreSQL behaviour of the exams & results
// models (05_Schema.md §3.8) — band-overlap EXCLUDE, marks <= max CHECK +
// exam_marks_max_check trigger, published-marks lock with the correction
// escape hatch, cross-school composite FKs, RLS isolation and the DELETE
// revocation for the runtime role sms_app.

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../../../.env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL must be set for the exam-models test");
}
const appConnectionString = process.env.SMS_APP_DATABASE_URL;

const pool = new pg.Pool({ connectionString });
const appPool = appConnectionString
  ? new pg.Pool({ connectionString: appConnectionString })
  : null;

interface TenantCtx {
  schoolId: string;
  userId: string;
  platformMode: boolean;
}

let tenant: TenantCtx = { schoolId: "", userId: "", platformMode: false };

const SET_CTX = `SELECT set_config('app.current_school_id', $1, true),
                        set_config('app.current_user_id', $2, true),
                        set_config('app.platform_mode', $3, true)`;

interface RunOptions {
  readonly correctionFlag?: boolean;
}

async function runOn(
  p: pg.Pool,
  text: string,
  values?: unknown[],
  options: RunOptions = {},
): Promise<pg.QueryResult> {
  const client = await p.connect();
  try {
    await client.query("BEGIN");
    await client.query(SET_CTX, [
      tenant.schoolId,
      tenant.userId,
      tenant.platformMode ? "on" : "off",
    ]);
    if (options.correctionFlag === true) {
      await client.query(
        `SELECT set_config('app.allow_published_correction', 'on', true)`,
      );
    }
    const result = await client.query(text, values as unknown[]);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function run(
  text: string,
  values?: unknown[],
  options: RunOptions = {},
): Promise<pg.QueryResult> {
  return runOn(pool, text, values, options);
}

async function q<T extends pg.QueryResultRow>(
  text: string,
  values?: unknown[],
  options: RunOptions = {},
): Promise<T[]> {
  const result = await run(text, values, options);
  return result.rows as T[];
}

function pgError(error: unknown): { code?: string; message: string } {
  const err = error as { code?: string; message?: string };
  return { code: err.code, message: err.message ?? String(error) };
}

const runId = randomUUID().slice(0, 8);
let slugCounter = 0;

async function createUser(label: string): Promise<string> {
  const rows = await q<{ id: string }>(
    `INSERT INTO users (email, name) VALUES ($1, $2) RETURNING id`,
    [`p1101-${label}-${runId}@example.test`, "P11-01 Integration User"],
  );
  return rows[0]!.id;
}

async function createSchool(ownerId: string, name: string): Promise<string> {
  const id = randomUUID();
  slugCounter += 1;
  tenant = { schoolId: id, userId: ownerId, platformMode: false };
  await run(
    `INSERT INTO schools (id, name, slug, created_by) VALUES ($1, $2, $3, $4)`,
    [id, name, `p1101-${runId}-${slugCounter}`, ownerId],
  );
  return id;
}

interface Structure {
  yearId: string;
  classId: string;
  sectionId: string;
  subjectId: string;
  studentId: string;
  enrollmentId: string;
  scaleId: string;
}

async function createStructure(
  schoolId: string,
  userId: string,
  label: string,
): Promise<Structure> {
  tenant = { schoolId, userId, platformMode: false };
  const year = await q<{ id: string }>(
    `INSERT INTO academic_years (school_id, name, starts_on, ends_on, is_current)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', true) RETURNING id`,
    [schoolId, `P11 Year ${label}`],
  );
  const klass = await q<{ id: string }>(
    `INSERT INTO classes (school_id, name, code) VALUES ($1, $2, $3) RETURNING id`,
    [schoolId, `Class 9 ${label}`, `C9${label}`],
  );
  const section = await q<{ id: string }>(
    `INSERT INTO sections (school_id, class_id, name, capacity)
     VALUES ($1, $2, 'A', 40) RETURNING id`,
    [schoolId, klass[0]!.id],
  );
  const subject = await q<{ id: string }>(
    `INSERT INTO subjects (school_id, name, code) VALUES ($1, $2, $3) RETURNING id`,
    [schoolId, `Mathematics ${label}`, `M${label}`],
  );
  const student = await q<{ id: string }>(
    `INSERT INTO students (school_id, student_code, full_name, date_of_birth)
     VALUES ($1, $2, 'P11 Student', '2012-04-01') RETURNING id`,
    [schoolId, `P11-STU-${label}`],
  );
  const enrollment = await q<{ id: string }>(
    `INSERT INTO student_enrollments (school_id, student_id, academic_year_id, class_id, section_id, roll_no)
     VALUES ($1, $2, $3, $4, $5, 1) RETURNING id`,
    [schoolId, student[0]!.id, year[0]!.id, klass[0]!.id, section[0]!.id],
  );
  const scale = await q<{ id: string }>(
    `INSERT INTO grading_scales (school_id, name, is_default)
     VALUES ($1, $2, true) RETURNING id`,
    [schoolId, `Scale ${label}`],
  );
  await run(
    `INSERT INTO grading_scale_bands
       (school_id, scale_id, min_percent, max_percent, grade_label, grade_point, is_pass)
     VALUES ($1, $2, 0, 39.99, 'F', 0, false), ($1, $2, 40, 100, 'A', 5, true)`,
    [schoolId, scale[0]!.id],
  );
  return {
    yearId: year[0]!.id,
    classId: klass[0]!.id,
    sectionId: section[0]!.id,
    subjectId: subject[0]!.id,
    studentId: student[0]!.id,
    enrollmentId: enrollment[0]!.id,
    scaleId: scale[0]!.id,
  };
}

interface ExamFixture {
  examId: string;
  examSubjectId: string;
}

async function createExam(
  schoolId: string,
  structure: Structure,
  name: string,
  userId: string = userA,
): Promise<ExamFixture> {
  tenant = { schoolId, userId, platformMode: false };
  const exam = await q<{ id: string }>(
    `INSERT INTO exams
       (school_id, academic_year_id, class_id, name, grading_scale_id, starts_on, ends_on)
     VALUES ($1, $2, $3, $4, $5, '2026-06-01', '2026-06-10') RETURNING id`,
    [schoolId, structure.yearId, structure.classId, name, structure.scaleId],
  );
  const examSubject = await q<{ id: string }>(
    `INSERT INTO exam_subjects (school_id, exam_id, subject_id, max_marks, pass_marks)
     VALUES ($1, $2, $3, 100, 33) RETURNING id`,
    [schoolId, exam[0]!.id, structure.subjectId],
  );
  return { examId: exam[0]!.id, examSubjectId: examSubject[0]!.id };
}

let userA = "";
let userB = "";
let schoolA = "";
let schoolB = "";
let structureA: Structure;
let structureB: Structure;

beforeAll(async () => {
  userA = await createUser("school-a-admin");
  userB = await createUser("school-b-admin");
  schoolA = await createSchool(userA, "P11 School A");
  schoolB = await createSchool(userB, "P11 School B");
  structureA = await createStructure(schoolA, userA, "A");
  structureB = await createStructure(schoolB, userB, "B");
});

afterAll(async () => {
  await Promise.all([pool.end(), appPool?.end()]);
});

describe("P11-01: grading scale bands", () => {
  it("rejects overlapping bands of one scale via the EXCLUDE constraint", async () => {
    tenant = { schoolId: schoolA, userId: userA, platformMode: false };
    const error = await run(
      `INSERT INTO grading_scale_bands
         (school_id, scale_id, min_percent, max_percent, grade_label, grade_point, is_pass)
       VALUES ($1, $2, 39.99, 60, 'B', 4, true)`,
      [schoolA, structureA.scaleId],
    ).catch((err: unknown) => err);
    expect(pgError(error).code).toBe("23P01");
  });

  it("allows the same range on a different scale", async () => {
    tenant = { schoolId: schoolA, userId: userA, platformMode: false };
    const scale = await q<{ id: string }>(
      `INSERT INTO grading_scales (school_id, name) VALUES ($1, 'Second Scale') RETURNING id`,
      [schoolA],
    );
    await run(
      `INSERT INTO grading_scale_bands
         (school_id, scale_id, min_percent, max_percent, grade_label, grade_point, is_pass)
       VALUES ($1, $2, 40, 100, 'A', 5, true)`,
      [schoolA, scale[0]!.id],
    );
  });

  it("rejects inverted or out-of-range percentages (CHECK)", async () => {
    tenant = { schoolId: schoolA, userId: userA, platformMode: false };
    const inverted = await run(
      `INSERT INTO grading_scale_bands
         (school_id, scale_id, min_percent, max_percent, grade_label, grade_point, is_pass)
       VALUES ($1, $2, 70, 60, 'X', 1, true)`,
      [schoolA, structureA.scaleId],
    ).catch((err: unknown) => err);
    expect(pgError(inverted).code).toBe("23514");

    const over = await run(
      `INSERT INTO grading_scale_bands
         (school_id, scale_id, min_percent, max_percent, grade_label, grade_point, is_pass)
       VALUES ($1, $2, 90, 120, 'X', 1, true)`,
      [schoolA, structureA.scaleId],
    ).catch((err: unknown) => err);
    expect(pgError(over).code).toBe("23514");
  });

  it("allows only one default scale per school (partial unique)", async () => {
    tenant = { schoolId: schoolA, userId: userA, platformMode: false };
    const error = await run(
      `INSERT INTO grading_scales (school_id, name, is_default)
       VALUES ($1, 'Another Default', true)`,
      [schoolA],
    ).catch((err: unknown) => err);
    expect(pgError(error).code).toBe("23505");
  });
});

describe("P11-01: exams and exam subjects", () => {
  it("rejects an exam referencing another school's grading scale (composite FK)", async () => {
    tenant = { schoolId: schoolA, userId: userA, platformMode: false };
    const error = await run(
      `INSERT INTO exams
         (school_id, academic_year_id, class_id, name, grading_scale_id, starts_on, ends_on)
       VALUES ($1, $2, $3, 'Cross Tenant Scale', $4, '2026-06-01', '2026-06-10')`,
      [schoolA, structureA.yearId, structureA.classId, structureB.scaleId],
    ).catch((err: unknown) => err);
    expect(pgError(error).code).toBe("23503");
  });

  it("rejects an exam whose dates are inverted and a subject with pass > max", async () => {
    tenant = { schoolId: schoolA, userId: userA, platformMode: false };
    const dates = await run(
      `INSERT INTO exams
         (school_id, academic_year_id, class_id, name, grading_scale_id, starts_on, ends_on)
       VALUES ($1, $2, $3, 'Bad Dates', $4, '2026-06-10', '2026-06-01')`,
      [schoolA, structureA.yearId, structureA.classId, structureA.scaleId],
    ).catch((err: unknown) => err);
    expect(pgError(dates).code).toBe("23514");

    const fixture = await createExam(schoolA, structureA, "Marks Check Exam");
    const passOverMax = await run(
      `INSERT INTO exam_subjects (school_id, exam_id, subject_id, max_marks, pass_marks)
       VALUES ($1, $2, $3, 50, 60)`,
      [schoolA, fixture.examId, structureA.subjectId],
    ).catch((err: unknown) => err);
    // Duplicate (exam_id, subject_id) unique fires before the CHECK here, so
    // use a fresh subject for the CHECK probe.
    expect(["23505", "23514"]).toContain(pgError(passOverMax).code);

    const subject2 = await q<{ id: string }>(
      `INSERT INTO subjects (school_id, name, code) VALUES ($1, 'Physics', 'PHY') RETURNING id`,
      [schoolA],
    );
    const overMax = await run(
      `INSERT INTO exam_subjects (school_id, exam_id, subject_id, max_marks, pass_marks)
       VALUES ($1, $2, $3, 50, 60)`,
      [schoolA, fixture.examId, subject2[0]!.id],
    ).catch((err: unknown) => err);
    expect(pgError(overMax).code).toBe("23514");
  });
});

describe("P11-01: exam marks (CHECK + trigger)", () => {
  it("rejects marks above the subject maximum and present rows without marks", async () => {
    tenant = { schoolId: schoolA, userId: userA, platformMode: false };
    const fixture = await createExam(
      schoolA,
      structureA,
      "Marks Validation Exam",
    );
    const over = await run(
      `INSERT INTO exam_marks
         (school_id, exam_subject_id, student_id, enrollment_id, status, marks_obtained, entered_by)
       VALUES ($1, $2, $3, $4, 'present', 101, $5)`,
      [
        schoolA,
        fixture.examSubjectId,
        structureA.studentId,
        structureA.enrollmentId,
        userA,
      ],
    ).catch((err: unknown) => err);
    expect(pgError(over).code).toBe("23514");
    expect(pgError(over).message).toContain("max_marks");

    const missing = await run(
      `INSERT INTO exam_marks
         (school_id, exam_subject_id, student_id, enrollment_id, status, marks_obtained, entered_by)
       VALUES ($1, $2, $3, $4, 'present', NULL, $5)`,
      [
        schoolA,
        fixture.examSubjectId,
        structureA.studentId,
        structureA.enrollmentId,
        userA,
      ],
    ).catch((err: unknown) => err);
    expect(pgError(missing).code).toBe("23514");

    const negative = await run(
      `INSERT INTO exam_marks
         (school_id, exam_subject_id, student_id, enrollment_id, status, marks_obtained, entered_by)
       VALUES ($1, $2, $3, $4, 'present', -1, $5)`,
      [
        schoolA,
        fixture.examSubjectId,
        structureA.studentId,
        structureA.enrollmentId,
        userA,
      ],
    ).catch((err: unknown) => err);
    expect(pgError(negative).code).toBe("23514");
  });

  it("accepts absent/withheld rows without marks and blocks writes after publish", async () => {
    tenant = { schoolId: schoolA, userId: userA, platformMode: false };
    const fixture = await createExam(
      schoolA,
      structureA,
      "Published Lock Exam",
    );
    await run(
      `INSERT INTO exam_marks
         (school_id, exam_subject_id, student_id, enrollment_id, status, marks_obtained, entered_by)
       VALUES ($1, $2, $3, $4, 'absent', NULL, $5)`,
      [
        schoolA,
        fixture.examSubjectId,
        structureA.studentId,
        structureA.enrollmentId,
        userA,
      ],
    );

    await run(
      `UPDATE exams SET status = 'published', published_at = now(),
                 published_by = $2 WHERE id = $1`,
      [fixture.examId, userA],
    );

    const blocked = await run(
      `UPDATE exam_marks SET status = 'present', marks_obtained = 80
        WHERE exam_subject_id = $1 AND student_id = $2`,
      [fixture.examSubjectId, structureA.studentId],
    ).catch((err: unknown) => err);
    expect(pgError(blocked).code).toBe("23514");
    expect(pgError(blocked).message).toContain("published");

    // The documented correction escape hatch (P11-05) opens the lock.
    await run(
      `UPDATE exam_marks SET status = 'present', marks_obtained = 80
        WHERE exam_subject_id = $1 AND student_id = $2`,
      [fixture.examSubjectId, structureA.studentId],
      { correctionFlag: true },
    );
    const rows = await q<{ marks_obtained: string }>(
      `SELECT marks_obtained::text AS marks_obtained FROM exam_marks
        WHERE exam_subject_id = $1 AND student_id = $2`,
      [fixture.examSubjectId, structureA.studentId],
    );
    expect(rows[0]!.marks_obtained).toBe("80.00");
  });
});

describe("P11-01: result rows, RLS and runtime-role revokes", () => {
  it("rejects a correction reason shorter than 5 characters", async () => {
    tenant = { schoolId: schoolA, userId: userA, platformMode: false };
    const fixture = await createExam(
      schoolA,
      structureA,
      "Correction Check Exam",
    );
    const error = await run(
      `INSERT INTO result_corrections
         (school_id, exam_id, student_id, exam_subject_id, old_status, new_status,
          reason, corrected_by)
       VALUES ($1, $2, $3, $4, 'present', 'present', 'oops', $5)`,
      [
        schoolA,
        fixture.examId,
        structureA.studentId,
        fixture.examSubjectId,
        userA,
      ],
    ).catch((err: unknown) => err);
    expect(pgError(error).code).toBe("23514");
  });

  it("hides school B rows from school A's context (RLS) and fails closed", async () => {
    const fixture = await createExam(
      schoolB,
      structureB,
      "Tenant B Exam",
      userB,
    );
    const ctxA = { schoolId: schoolA, userId: userA, platformMode: false };
    const ctxB = { schoolId: schoolB, userId: userB, platformMode: false };
    tenant = ctxA;
    const seenInA = await q<{ count: number }>(
      `SELECT count(*)::int AS count FROM exams WHERE id = $1`,
      [fixture.examId],
    );
    expect(seenInA[0]!.count).toBe(0);

    tenant = ctxB;
    const seenInB = await q<{ count: number }>(
      `SELECT count(*)::int AS count FROM exams WHERE id = $1`,
      [fixture.examId],
    );
    expect(seenInB[0]!.count).toBe(1);

    tenant = { schoolId: "", userId: "", platformMode: false };
    const seenNoCtx = await q<{ count: number }>(
      `SELECT count(*)::int AS count FROM exams WHERE id = $1`,
      [fixture.examId],
    );
    expect(seenNoCtx[0]!.count).toBe(0);
  });

  it("denies DELETE and TRUNCATE on result tables to sms_app", async () => {
    if (appPool === null) {
      throw new Error("SMS_APP_DATABASE_URL is required for the revoke probe");
    }
    tenant = { schoolId: schoolA, userId: userA, platformMode: false };
    for (const table of ["exam_marks", "exam_results", "result_corrections"]) {
      const deleted = await runOn(appPool, `DELETE FROM ${table}`).catch(
        (err: unknown) => err,
      );
      expect(pgError(deleted).code, `${table} DELETE`).toBe("42501");
      const truncated = await runOn(appPool, `TRUNCATE ${table}`).catch(
        (err: unknown) => err,
      );
      expect(pgError(truncated).code, `${table} TRUNCATE`).toBe("42501");
    }
  });

  it("links school_settings.default_grading_scale_id to a scale of the same school", async () => {
    tenant = { schoolId: schoolA, userId: userA, platformMode: false };
    await run(`INSERT INTO school_settings (school_id) VALUES ($1)`, [schoolA]);
    const cross = await run(
      `UPDATE school_settings SET default_grading_scale_id = $1 WHERE school_id = $2`,
      [structureB.scaleId, schoolA],
    ).catch((err: unknown) => err);
    expect(pgError(cross).code).toBe("23503");

    await run(
      `UPDATE school_settings SET default_grading_scale_id = $1 WHERE school_id = $2`,
      [structureA.scaleId, schoolA],
    );
    const rows = await q<{ default_grading_scale_id: string }>(
      `SELECT default_grading_scale_id FROM school_settings WHERE school_id = $1`,
      [schoolA],
    );
    expect(rows[0]!.default_grading_scale_id).toBe(structureA.scaleId);
  });
});
