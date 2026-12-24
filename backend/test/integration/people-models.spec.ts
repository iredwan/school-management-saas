import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// P8-01 integration tests: real PostgreSQL behaviour of the people, guardian,
// enrollment, teacher and admission models (05_Schema.md §3.4/§3.5) — the
// constraint checks (one active enrollment per year, one primary guardian,
// unique roll per section, teacher status domain, rejection note), the
// composite tenant FKs that make cross-school references impossible and the
// RLS isolation. Runs as the owner role inside the tenant context because RLS
// is ENABLEd + FORCEd (05_Schema.md §2.2).

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../../../.env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error(
    "DATABASE_URL must be set for the people-models integration tests",
  );
}

const pool = new pg.Pool({ connectionString });

interface TenantCtx {
  schoolId: string;
  userId: string;
  platformMode: boolean;
}

let tenant: TenantCtx = { schoolId: "", userId: "", platformMode: false };

function setCtx(next: Partial<TenantCtx>): void {
  tenant = { ...tenant, ...next };
}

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

function nextSlug(): string {
  slugCounter += 1;
  return `p801-${runId}-${slugCounter}`;
}

async function createUser(label: string): Promise<string> {
  const rows = await q<{ id: string }>(
    `INSERT INTO users (email, name) VALUES ($1, $2) RETURNING id`,
    [`p801-${label}-${runId}@example.test`, "P8-01 Integration User"],
  );
  return rows[0].id as string;
}

async function createSchool(ownerId: string, name: string): Promise<string> {
  const id = randomUUID();
  setCtx({ schoolId: id, userId: ownerId, platformMode: false });
  await run(
    `INSERT INTO schools (id, name, slug, created_by) VALUES ($1, $2, $3, $4)`,
    [id, name, nextSlug(), ownerId],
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
  setCtx({ schoolId, userId, platformMode: false });
  const year = await q<{ id: string }>(
    `INSERT INTO academic_years (school_id, name, starts_on, ends_on, status, is_current)
     VALUES ($1, $2, $3, $4, 'active', true) RETURNING id`,
    [schoolId, `Year ${label}`, "2026-01-01", "2026-12-31"],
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

async function createStudent(schoolId: string, code: string): Promise<string> {
  const rows = await q<{ id: string }>(
    `INSERT INTO students (school_id, student_code, full_name, date_of_birth)
     VALUES ($1, $2, $3, '2015-05-10') RETURNING id`,
    [schoolId, code, `Student ${code}`],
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
  schoolA = await createSchool(userA, "P8-01 School A");
  schoolB = await createSchool(userB, "P8-01 School B");
  structureA = await createStructure(schoolA, userA, "A");
  structureB = await createStructure(schoolB, userB, "B");
});

afterAll(async () => {
  await pool.end();
});

function asSchool(schoolId: string, userId: string): void {
  setCtx({ schoolId, userId, platformMode: false });
}

describe("P8-01: student_enrollments constraints", () => {
  it("allows only one active enrollment per student and academic year", async () => {
    asSchool(schoolA, userA);
    const studentId = await createStudent(schoolA, "ENR-1");
    await q(
      `INSERT INTO student_enrollments (school_id, student_id, academic_year_id, class_id, section_id, roll_no)
       VALUES ($1, $2, $3, $4, $5, 1)`,
      [
        schoolA,
        studentId,
        structureA.yearId,
        structureA.classId,
        structureA.sectionId,
      ],
    );

    const duplicate = await run(
      `INSERT INTO student_enrollments (school_id, student_id, academic_year_id, class_id, section_id, roll_no)
       VALUES ($1, $2, $3, $4, $5, 2)`,
      [
        schoolA,
        studentId,
        structureA.yearId,
        structureA.classId,
        structureA.sectionId,
      ],
    ).catch((error: unknown) => error);
    expect(pgError(duplicate).code).toBe("23505");
    expect(pgError(duplicate).message).toContain(
      "student_enrollments_active_year_key",
    );

    // A non-active historical row for the same year is allowed (history is
    // never overwritten — US-024).
    await q(
      `INSERT INTO student_enrollments (school_id, student_id, academic_year_id, class_id, section_id, status)
       VALUES ($1, $2, $3, $4, $5, 'withdrawn')`,
      [
        schoolA,
        studentId,
        structureA.yearId,
        structureA.classId,
        structureA.sectionId,
      ],
    );
  });

  it("blocks duplicate roll numbers inside a section for the same year", async () => {
    asSchool(schoolA, userA);
    const first = await createStudent(schoolA, "ROLL-1");
    const second = await createStudent(schoolA, "ROLL-2");
    await q(
      `INSERT INTO student_enrollments (school_id, student_id, academic_year_id, class_id, section_id, roll_no)
       VALUES ($1, $2, $3, $4, $5, 7)`,
      [
        schoolA,
        first,
        structureA.yearId,
        structureA.classId,
        structureA.sectionId,
      ],
    );
    const conflict = await run(
      `INSERT INTO student_enrollments (school_id, student_id, academic_year_id, class_id, section_id, roll_no)
       VALUES ($1, $2, $3, $4, $5, 7)`,
      [
        schoolA,
        second,
        structureA.yearId,
        structureA.classId,
        structureA.sectionId,
      ],
    ).catch((error: unknown) => error);
    expect(pgError(conflict).code).toBe("23505");
    expect(pgError(conflict).message).toContain(
      "student_enrollments_section_roll_key",
    );

    // roll_no must be positive (CHECK).
    const negative = await run(
      `INSERT INTO student_enrollments (school_id, student_id, academic_year_id, class_id, section_id, roll_no)
       VALUES ($1, $2, $3, $4, $5, 0)`,
      [
        schoolA,
        second,
        structureA.yearId,
        structureA.classId,
        structureA.sectionId,
      ],
    ).catch((error: unknown) => error);
    expect(pgError(negative).code).toBe("23514");
  });

  it("rejects a cross-school enrollment through the composite FK", async () => {
    asSchool(schoolA, userA);
    const studentId = await createStudent(schoolA, "XTENANT-1");
    const leak = await run(
      `INSERT INTO student_enrollments (school_id, student_id, academic_year_id, class_id, section_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        schoolA,
        studentId,
        structureB.yearId,
        structureB.classId,
        structureB.sectionId,
      ],
    ).catch((error: unknown) => error);
    expect(pgError(leak).code).toBe("23503");
  });
});

describe("P8-01: guardian constraints", () => {
  it("allows at most one primary guardian per student", async () => {
    asSchool(schoolA, userA);
    const studentId = await createStudent(schoolA, "GRD-1");
    const guardianA = await q<{ id: string }>(
      `INSERT INTO guardians (school_id, full_name, phone) VALUES ($1, 'Guardian One', '01700000001') RETURNING id`,
      [schoolA],
    );
    const guardianB = await q<{ id: string }>(
      `INSERT INTO guardians (school_id, full_name, phone) VALUES ($1, 'Guardian Two', '01700000002') RETURNING id`,
      [schoolA],
    );
    await q(
      `INSERT INTO student_guardians (school_id, student_id, guardian_id, relation, is_primary)
       VALUES ($1, $2, $3, 'mother', true)`,
      [schoolA, studentId, guardianA[0].id],
    );
    const secondPrimary = await run(
      `INSERT INTO student_guardians (school_id, student_id, guardian_id, relation, is_primary)
       VALUES ($1, $2, $3, 'father', true)`,
      [schoolA, studentId, guardianB[0].id],
    ).catch((error: unknown) => error);
    expect(pgError(secondPrimary).code).toBe("23505");
    expect(pgError(secondPrimary).message).toContain(
      "student_guardians_one_primary_key",
    );

    // A second non-primary guardian is fine.
    await q(
      `INSERT INTO student_guardians (school_id, student_id, guardian_id, relation, is_primary)
       VALUES ($1, $2, $3, 'father', false)`,
      [schoolA, studentId, guardianB[0].id],
    );

    // A guardian of another school cannot be linked (composite FK).
    asSchool(schoolB, userB);
    const foreign = await q<{ id: string }>(
      `INSERT INTO guardians (school_id, full_name) VALUES ($1, 'Foreign Guardian') RETURNING id`,
      [schoolB],
    );
    asSchool(schoolA, userA);
    const crossLink = await run(
      `INSERT INTO student_guardians (school_id, student_id, guardian_id, relation, is_primary)
       VALUES ($1, $2, $3, 'guardian', false)`,
      [schoolA, studentId, foreign[0].id],
    ).catch((error: unknown) => error);
    expect(pgError(crossLink).code).toBe("23503");
  });
});

describe("P8-01: student and teacher value constraints", () => {
  it("rejects a future date of birth and an empty name (CHECK)", async () => {
    asSchool(schoolA, userA);
    const future = await run(
      `INSERT INTO students (school_id, student_code, full_name, date_of_birth)
       VALUES ($1, 'DOB-1', 'Future Child', CURRENT_DATE + 1)`,
      [schoolA],
    ).catch((error: unknown) => error);
    expect(pgError(future).code).toBe("23514");

    const emptyName = await run(
      `INSERT INTO students (school_id, student_code, full_name) VALUES ($1, 'NAME-1', '')`,
      [schoolA],
    ).catch((error: unknown) => error);
    expect(pgError(emptyName).code).toBe("23514");
  });

  it("reserves the student code permanently inside a school", async () => {
    asSchool(schoolA, userA);
    await createStudent(schoolA, "UNIQUE-1");
    const duplicate = await run(
      `INSERT INTO students (school_id, student_code, full_name) VALUES ($1, 'UNIQUE-1', 'Another')`,
      [schoolA],
    ).catch((error: unknown) => error);
    expect(pgError(duplicate).code).toBe("23505");
  });

  it("restricts teacher status to active|inactive and links one profile per user", async () => {
    asSchool(schoolA, userA);
    const invalidStatus = await run(
      `INSERT INTO teachers (school_id, employee_code, full_name, status)
       VALUES ($1, 'T-1', 'Bad Status', 'graduated')`,
      [schoolA],
    ).catch((error: unknown) => error);
    expect(pgError(invalidStatus).code).toBe("23514");

    await q(
      `INSERT INTO teachers (school_id, employee_code, full_name, user_id)
       VALUES ($1, 'T-2', 'First Profile', $2)`,
      [schoolA, userA],
    );
    const secondProfile = await run(
      `INSERT INTO teachers (school_id, employee_code, full_name, user_id)
       VALUES ($1, 'T-3', 'Second Profile', $2)`,
      [schoolA, userA],
    ).catch((error: unknown) => error);
    expect(pgError(secondProfile).code).toBe("23505");
    expect(pgError(secondProfile).message).toContain(
      "teachers_school_user_key",
    );
  });

  it("treats NULLs as equal in the teacher_assignments scope unique index", async () => {
    asSchool(schoolA, userA);
    const teacher = await q<{ id: string }>(
      `INSERT INTO teachers (school_id, employee_code, full_name) VALUES ($1, 'T-ASG', 'Assignee') RETURNING id`,
      [schoolA],
    );
    const insert = (): Promise<pg.QueryResult> =>
      run(
        `INSERT INTO teacher_assignments (school_id, teacher_id, academic_year_id, class_id)
         VALUES ($1, $2, $3, $4)`,
        [schoolA, teacher[0].id, structureA.yearId, structureA.classId],
      );
    await insert();
    const duplicate = await insert().catch((error: unknown) => error);
    expect(pgError(duplicate).code).toBe("23505");
    expect(pgError(duplicate).message).toContain(
      "teacher_assignments_unique_scope_key",
    );
  });
});

describe("P8-01: admission and promotion constraints", () => {
  it("requires a decision note for a rejected application", async () => {
    asSchool(schoolA, userA);
    const base = `INSERT INTO admission_applications
      (school_id, application_no, applicant_name, guardian_name, guardian_phone,
       target_academic_year_id, target_class_id, status, decision_note, created_by)
      VALUES ($1, $2, 'Applicant', 'Guardian', '01711111111', $3, $4, $5, $6, $7)`;
    const rejectedWithoutNote = await run(base, [
      schoolA,
      "ADM-1",
      structureA.yearId,
      structureA.classId,
      "rejected",
      null,
      userA,
    ]).catch((error: unknown) => error);
    expect(pgError(rejectedWithoutNote).code).toBe("23514");

    await q(base, [
      schoolA,
      "ADM-2",
      structureA.yearId,
      structureA.classId,
      "rejected",
      "Documents incomplete",
      userA,
    ]);
  });

  it("restricts promotion run status to its domain", async () => {
    asSchool(schoolA, userA);
    const invalid = await run(
      `INSERT INTO promotion_runs
        (school_id, from_academic_year_id, to_academic_year_id, from_class_id,
         to_class_id, status, created_by)
       VALUES ($1, $2, $2, $3, $3, 'done', $4)`,
      [schoolA, structureA.yearId, structureA.classId, userA],
    ).catch((error: unknown) => error);
    expect(pgError(invalid).code).toBe("23514");
  });
});

describe("P8-01: row-level security", () => {
  it("hides school A's students from school B and blocks cross-school writes", async () => {
    asSchool(schoolA, userA);
    const studentId = await createStudent(schoolA, "RLS-1");

    asSchool(schoolB, userB);
    const hidden = await q<{ id: string }>(
      `SELECT id FROM students WHERE id = $1`,
      [studentId],
    );
    expect(hidden).toHaveLength(0);

    const foreignInsert = await run(
      `INSERT INTO students (school_id, student_code, full_name) VALUES ($1, 'RLS-X', 'Injected')`,
      [schoolA],
    ).catch((error: unknown) => error);
    expect(pgError(foreignInsert).code).toBe("42501");

    // No context at all → nothing visible (fail closed).
    setCtx({ schoolId: "", userId: "", platformMode: false });
    const none = await q<{ id: string }>(`SELECT id FROM students`);
    expect(none).toHaveLength(0);
  });
});
