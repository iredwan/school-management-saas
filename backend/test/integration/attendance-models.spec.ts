import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// P9-01 integration tests: real PostgreSQL behaviour of the attendance models
// (05_Schema.md §3.6) — one session per class/section/date/period/subject
// (NULLS NOT DISTINCT), one record per student per session, the composite
// tenant FKs that make cross-school references impossible and RLS isolation.
// Runs as the owner role inside the tenant context because RLS is ENABLEd +
// FORCEd (05_Schema.md §2.2).

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../../../.env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error(
    "DATABASE_URL must be set for the attendance-models integration tests",
  );
}

const pool = new pg.Pool({ connectionString });

interface TenantCtx {
  schoolId: string;
  userId: string;
  platformMode: boolean;
}

let tenant: TenantCtx = { schoolId: "", userId: "", platformMode: false };

const SET_CTX = `SELECT set_config('app.current_school_id', $1, true),
                        set_config('app.current_user_id', $2, true),
                        set_config('app.platform_mode', $3, true)`;

async function run(text: string, values?: unknown[]): Promise<pg.QueryResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(SET_CTX, [
      tenant.schoolId,
      tenant.userId,
      tenant.platformMode ? "on" : "off",
    ]);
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

async function q<T extends pg.QueryResultRow>(
  text: string,
  values?: unknown[],
): Promise<T[]> {
  const result = await run(text, values);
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
    [`p901-${label}-${runId}@example.test`, "P9-01 Integration User"],
  );
  return rows[0].id as string;
}

async function createSchool(ownerId: string, name: string): Promise<string> {
  const id = randomUUID();
  slugCounter += 1;
  tenant = { schoolId: id, userId: ownerId, platformMode: false };
  await run(
    `INSERT INTO schools (id, name, slug, created_by) VALUES ($1, $2, $3, $4)`,
    [id, name, `p901-${runId}-${slugCounter}`, ownerId],
  );
  return id;
}

interface Structure {
  yearId: string;
  classId: string;
  sectionId: string;
  subjectId: string;
}

async function createStructure(
  schoolId: string,
  userId: string,
  label: string,
): Promise<Structure> {
  tenant = { schoolId, userId, platformMode: false };
  const year = await q<{ id: string }>(
    `INSERT INTO academic_years (school_id, name, starts_on, ends_on, status, is_current)
     VALUES ($1, $2, '2026-01-01', '2026-12-31', 'active', true) RETURNING id`,
    [schoolId, `Year ${label}`],
  );
  const klass = await q<{ id: string }>(
    `INSERT INTO classes (school_id, name, code) VALUES ($1, $2, $3) RETURNING id`,
    [schoolId, `Class ${label}`, `C-${label}`],
  );
  const section = await q<{ id: string }>(
    `INSERT INTO sections (school_id, class_id, name, capacity) VALUES ($1, $2, 'A', 40) RETURNING id`,
    [schoolId, klass[0].id],
  );
  const subject = await q<{ id: string }>(
    `INSERT INTO subjects (school_id, name, code) VALUES ($1, $2, $3) RETURNING id`,
    [schoolId, `Subject ${label}`, `S-${label}`],
  );
  return {
    yearId: year[0].id,
    classId: klass[0].id,
    sectionId: section[0].id,
    subjectId: subject[0].id,
  };
}

let rollCounter = 0;

async function createEnrollment(
  schoolId: string,
  structure: Structure,
  code: string,
): Promise<{ studentId: string; enrollmentId: string }> {
  rollCounter += 1;
  const student = await q<{ id: string }>(
    `INSERT INTO students (school_id, student_code, full_name, date_of_birth)
     VALUES ($1, $2, $3, '2015-05-10') RETURNING id`,
    [schoolId, code, `Student ${code}`],
  );
  const enrollment = await q<{ id: string }>(
    `INSERT INTO student_enrollments (school_id, student_id, academic_year_id, class_id, section_id, roll_no)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [
      schoolId,
      student[0].id,
      structure.yearId,
      structure.classId,
      structure.sectionId,
      rollCounter,
    ],
  );
  return { studentId: student[0].id, enrollmentId: enrollment[0].id };
}

async function createSession(
  schoolId: string,
  structure: Structure,
  userId: string,
  overrides: {
    subjectId?: string | null;
    periodNo?: number | null;
    date?: string;
  } = {},
): Promise<string> {
  const rows = await q<{ id: string }>(
    `INSERT INTO attendance_sessions
      (school_id, academic_year_id, class_id, section_id, subject_id, period_no,
       session_date, taken_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      schoolId,
      structure.yearId,
      structure.classId,
      structure.sectionId,
      overrides.subjectId ?? null,
      overrides.periodNo ?? null,
      overrides.date ?? "2026-06-01",
      userId,
    ],
  );
  return rows[0].id as string;
}

let schoolA = "";
let schoolB = "";
let userA = "";
let userB = "";
let structureA: Structure;
let structureB: Structure;

beforeAll(async () => {
  userA = await createUser("admin-a");
  userB = await createUser("admin-b");
  schoolA = await createSchool(userA, "P9-01 School A");
  schoolB = await createSchool(userB, "P9-01 School B");
  structureA = await createStructure(schoolA, userA, "A");
  structureB = await createStructure(schoolB, userB, "B");
});

afterAll(async () => {
  await pool.end();
});

function asSchool(schoolId: string, userId: string): void {
  tenant = { schoolId, userId, platformMode: false };
}

describe("P9-01: attendance_sessions uniqueness", () => {
  it("blocks a duplicate session slot, including NULL subject/period", async () => {
    asSchool(schoolA, userA);
    await createSession(schoolA, structureA, userA);

    const duplicate = await run(
      `INSERT INTO attendance_sessions
        (school_id, academic_year_id, class_id, section_id, session_date, taken_by)
       VALUES ($1, $2, $3, $4, '2026-06-01', $5)`,
      [schoolA, structureA.yearId, structureA.classId, structureA.sectionId, userA],
    ).catch((error: unknown) => error);
    expect(pgError(duplicate).code).toBe("23505");
    expect(pgError(duplicate).message).toContain(
      "attendance_sessions_unique_slot_key",
    );

    // A different date, period or subject is a different session.
    await createSession(schoolA, structureA, userA, { date: "2026-06-02" });
    await createSession(schoolA, structureA, userA, { periodNo: 1 });
    await createSession(schoolA, structureA, userA, { periodNo: 2 });
    await createSession(schoolA, structureA, userA, {
      subjectId: structureA.subjectId,
    });
  });
});

describe("P9-01: attendance_records uniqueness and tenant FKs", () => {
  it("blocks a second record for the same student in one session", async () => {
    asSchool(schoolA, userA);
    const sessionId = await createSession(schoolA, structureA, userA, {
      date: "2026-07-01",
    });
    const { studentId, enrollmentId } = await createEnrollment(
      schoolA,
      structureA,
      "ATT-1",
    );
    const insert = (): Promise<pg.QueryResult> =>
      run(
        `INSERT INTO attendance_records
          (school_id, session_id, student_id, enrollment_id, status, marked_by)
         VALUES ($1, $2, $3, $4, 'present', $5)`,
        [schoolA, sessionId, studentId, enrollmentId, userA],
      );
    await insert();
    const duplicate = await insert().catch((error: unknown) => error);
    expect(pgError(duplicate).code).toBe("23505");
    expect(pgError(duplicate).message).toContain(
      "attendance_records_school_id_session_id_student_id_key",
    );

    // An invalid status is rejected by the enum type.
    const { studentId: otherStudent, enrollmentId: otherEnrollment } =
      await createEnrollment(schoolA, structureA, "ATT-2");
    const invalidStatus = await run(
      `INSERT INTO attendance_records
        (school_id, session_id, student_id, enrollment_id, status, marked_by)
       VALUES ($1, $2, $3, $4, 'holiday', $5)`,
      [schoolA, sessionId, otherStudent, otherEnrollment, userA],
    ).catch((error: unknown) => error);
    expect(pgError(invalidStatus).code).toBe("22P02");
  });

  it("rejects a cross-school session or student reference", async () => {
    asSchool(schoolB, userB);
    const sessionB = await createSession(schoolB, structureB, userB, {
      date: "2026-07-01",
    });
    const { studentId: studentB, enrollmentId: enrollmentB } =
      await createEnrollment(schoolB, structureB, "ATT-B1");

    // School B's context referencing school A's student is rejected by RLS.
    asSchool(schoolA, userA);
    const foreignStudent = await run(
      `INSERT INTO attendance_records
        (school_id, session_id, student_id, enrollment_id, status, marked_by)
       VALUES ($1, $2, $3, $4, 'present', $5)`,
      [schoolA, sessionB, studentB, enrollmentB, userA],
    ).catch((error: unknown) => error);
    expect(["42501", "23503"]).toContain(pgError(foreignStudent).code);
  });
});

describe("P9-01: row-level security", () => {
  it("hides school A's attendance from school B and blocks cross-school writes", async () => {
    asSchool(schoolA, userA);
    const sessionId = await createSession(schoolA, structureA, userA, {
      date: "2026-08-01",
    });

    asSchool(schoolB, userB);
    const hidden = await q<{ id: string }>(
      `SELECT id FROM attendance_sessions WHERE id = $1`,
      [sessionId],
    );
    expect(hidden).toHaveLength(0);

    const foreignInsert = await run(
      `INSERT INTO attendance_sessions
        (school_id, academic_year_id, class_id, section_id, session_date, taken_by)
       VALUES ($1, $2, $3, $4, '2026-08-02', $5)`,
      [
        schoolA,
        structureA.yearId,
        structureA.classId,
        structureA.sectionId,
        userA,
      ],
    ).catch((error: unknown) => error);
    expect(pgError(foreignInsert).code).toBe("42501");

    tenant = { schoolId: "", userId: "", platformMode: false };
    const none = await q<{ id: string }>(`SELECT id FROM attendance_sessions`);
    expect(none).toHaveLength(0);
  });
});
