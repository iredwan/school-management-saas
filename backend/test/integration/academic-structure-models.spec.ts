import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// P7-01 integration tests: real PostgreSQL behaviour of the academic structure
// models (05_Schema.md §3.3) — CHECKs, the no-overlap EXCLUDE constraint, the
// "one current year" partial unique index and the composite tenant FKs that
// make cross-school references impossible. Requires DATABASE_URL pointing at a
// migrated throwaway database (owner role); every statement runs inside the
// tenant context because RLS is ENABLEd + FORCEd (05_Schema.md §2.2).

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../../../.env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error(
    "DATABASE_URL must be set for the academic-structure-models integration tests",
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
  return `p701-${runId}-${slugCounter}`;
}

async function createUser(label: string): Promise<string> {
  const rows = await q<{ id: string }>(
    `INSERT INTO users (email, name) VALUES ($1, $2) RETURNING id`,
    [`p701-${label}-${runId}@example.test`, "P7-01 Integration User"],
  );
  return rows[0].id as string;
}

async function createSchool(ownerId: string, name: string): Promise<string> {
  const id = randomUUID();
  // Sign-up pattern (05_Schema §6): the app generates the id and sets it as
  // the tenant context before inserting, so the schools INSERT policy matches
  // created_by = app.current_user_id().
  setCtx({ schoolId: id, userId: ownerId, platformMode: false });
  await run(
    `INSERT INTO schools (id, name, slug, created_by) VALUES ($1, $2, $3, $4)`,
    [id, name, nextSlug(), ownerId],
  );
  return id;
}

let schoolA = "";
let schoolB = "";
let userA = "";
let userB = "";

beforeAll(async () => {
  userA = await createUser("admin-a");
  userB = await createUser("admin-b");
  schoolA = await createSchool(userA, "P7-01 School A");
  schoolB = await createSchool(userB, "P7-01 School B");
});

afterAll(async () => {
  await pool.end();
});

function asSchool(schoolId: string, userId: string): void {
  setCtx({ schoolId, userId, platformMode: false });
}

describe("P7-01: academic_years constraints", () => {
  it("rejects a year whose end date is not after its start date (CHECK)", async () => {
    asSchool(schoolA, userA);
    const error = await run(
      `INSERT INTO academic_years (school_id, name, starts_on, ends_on)
       VALUES ($1, 'Backwards', '2026-12-31', '2026-01-01')`,
      [schoolA],
    ).catch(pgError);
    expect(error.code).toBe("23514");
    expect(error.message).toContain("academic_years_date_range_check");

    const sameDay = await run(
      `INSERT INTO academic_years (school_id, name, starts_on, ends_on)
       VALUES ($1, 'Single Day', '2026-05-05', '2026-05-05')`,
      [schoolA],
    ).catch(pgError);
    expect(sameDay.code).toBe("23514");
  });

  it("rejects overlapping date ranges inside one school (EXCLUDE)", async () => {
    asSchool(schoolA, userA);
    await run(
      `INSERT INTO academic_years (school_id, name, starts_on, ends_on)
       VALUES ($1, '2026', '2026-01-01', '2026-12-31')`,
      [schoolA],
    );

    // A range that overlaps the existing year — including a shared boundary
    // (the daterange is inclusive on both ends).
    const overlap = await run(
      `INSERT INTO academic_years (school_id, name, starts_on, ends_on)
       VALUES ($1, '2026-B', '2026-12-31', '2027-06-30')`,
      [schoolA],
    ).catch(pgError);
    expect(overlap.code).toBe("23P01");
    expect(overlap.message).toContain("academic_years_no_overlap");

    // Adjacent, non-overlapping ranges are fine.
    const adjacent = await run(
      `INSERT INTO academic_years (school_id, name, starts_on, ends_on)
       VALUES ($1, '2027', '2027-01-01', '2027-12-31')`,
      [schoolA],
    );
    expect(adjacent.rowCount).toBe(1);
  });

  it("allows the same date range in a different school", async () => {
    asSchool(schoolB, userB);
    const rows = await q<{ id: string }>(
      `INSERT INTO academic_years (school_id, name, starts_on, ends_on)
       VALUES ($1, '2026', '2026-01-01', '2026-12-31') RETURNING id`,
      [schoolB],
    );
    expect(rows).toHaveLength(1);
  });

  it("allows only one current academic year per school (partial unique)", async () => {
    asSchool(schoolA, userA);
    await run(
      `UPDATE academic_years SET is_current = true WHERE school_id = $1 AND name = '2026'`,
      [schoolA],
    );

    const second = await run(
      `UPDATE academic_years SET is_current = true WHERE school_id = $1 AND name = '2027'`,
      [schoolA],
    ).catch(pgError);
    expect(second.code).toBe("23505");
    expect(second.message).toContain("academic_years_one_current_key");

    // The set-current pattern (clear the old one in the same transaction) works.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(SET_CTX, [schoolA, userA, "off"]);
      await client.query(
        `UPDATE academic_years SET is_current = false WHERE school_id = $1`,
        [schoolA],
      );
      await client.query(
        `UPDATE academic_years SET is_current = true
         WHERE school_id = $1 AND name = '2027'`,
        [schoolA],
      );
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    const current = await q<{ name: string }>(
      `SELECT name FROM academic_years WHERE school_id = $1 AND is_current`,
      [schoolA],
    );
    expect(current.map((row) => row.name)).toEqual(["2027"]);

    // Another school's current year is unaffected.
    const other = await q<{ count: number }>(
      `SELECT count(*)::int AS count FROM academic_years
       WHERE school_id = $1 AND is_current`,
      [schoolB],
    );
    expect(other[0].count).toBe(0);
  });

  it("keeps academic-year names unique per school", async () => {
    asSchool(schoolA, userA);
    const duplicate = await run(
      `INSERT INTO academic_years (school_id, name, starts_on, ends_on)
       VALUES ($1, '2027', '2030-01-01', '2030-12-31')`,
      [schoolA],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");
    expect(duplicate.message).toContain("academic_years_school_id_name_key");
  });
});

describe("P7-01: class, section, subject constraints and tenant FKs", () => {
  it("keeps class codes and names unique per school only", async () => {
    asSchool(schoolA, userA);
    const classA = await q<{ id: string }>(
      `INSERT INTO classes (school_id, name, code) VALUES ($1, 'Class 6', 'C6') RETURNING id`,
      [schoolA],
    );
    expect(classA).toHaveLength(1);

    const duplicateCode = await run(
      `INSERT INTO classes (school_id, name, code) VALUES ($1, 'Class Six', 'C6')`,
      [schoolA],
    ).catch(pgError);
    expect(duplicateCode.code).toBe("23505");

    const duplicateName = await run(
      `INSERT INTO classes (school_id, name, code) VALUES ($1, 'Class 6', 'C06')`,
      [schoolA],
    ).catch(pgError);
    expect(duplicateName.code).toBe("23505");

    // Same code in another school is allowed.
    asSchool(schoolB, userB);
    const classB = await q<{ id: string }>(
      `INSERT INTO classes (school_id, name, code) VALUES ($1, 'Class 6', 'C6') RETURNING id`,
      [schoolB],
    );
    expect(classB).toHaveLength(1);
  });

  it("rejects a non-positive section capacity (CHECK)", async () => {
    asSchool(schoolA, userA);
    const classA = await q<{ id: string }>(
      `SELECT id FROM classes WHERE school_id = $1 AND code = 'C6'`,
      [schoolA],
    );
    const zero = await run(
      `INSERT INTO sections (school_id, class_id, name, capacity) VALUES ($1, $2, 'Zero', 0)`,
      [schoolA, classA[0].id],
    ).catch(pgError);
    expect(zero.code).toBe("23514");
    expect(zero.message).toContain("sections_capacity_positive_check");

    const negative = await run(
      `INSERT INTO sections (school_id, class_id, name, capacity) VALUES ($1, $2, 'Neg', -5)`,
      [schoolA, classA[0].id],
    ).catch(pgError);
    expect(negative.code).toBe("23514");

    // NULL capacity is allowed.
    const noCapacity = await run(
      `INSERT INTO sections (school_id, class_id, name) VALUES ($1, $2, 'A')`,
      [schoolA, classA[0].id],
    );
    expect(noCapacity.rowCount).toBe(1);

    // Section names are unique inside a class.
    const duplicate = await run(
      `INSERT INTO sections (school_id, class_id, name) VALUES ($1, $2, 'A')`,
      [schoolA, classA[0].id],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");
  });

  it("blocks a section pointing at another school's class (composite FK)", async () => {
    // Read school B's class id while acting as school B.
    asSchool(schoolB, userB);
    const classB = await q<{ id: string }>(
      `SELECT id FROM classes WHERE school_id = $1 AND code = 'C6'`,
      [schoolB],
    );
    expect(classB).toHaveLength(1);

    // Under school A's context the pair (schoolA, classB) does not exist in
    // classes, so the composite FK rejects the row (23503). A plain
    // single-column FK on class_id would happily accept it.
    asSchool(schoolA, userA);
    const error = await run(
      `INSERT INTO sections (school_id, class_id, name) VALUES ($1, $2, 'Cross')`,
      [schoolA, classB[0].id],
    ).catch(pgError);
    expect(error.code).toBe("23503");
    expect(error.message).toContain("sections_school_id_class_id_fkey");
  });

  it("class_subjects links only same-school classes and subjects", async () => {
    asSchool(schoolA, userA);
    const classA = await q<{ id: string }>(
      `SELECT id FROM classes WHERE school_id = $1 AND code = 'C6'`,
      [schoolA],
    );
    const subjectA = await q<{ id: string }>(
      `INSERT INTO subjects (school_id, name, code) VALUES ($1, 'Mathematics', 'MATH') RETURNING id`,
      [schoolA],
    );
    const link = await run(
      `INSERT INTO class_subjects (school_id, class_id, subject_id) VALUES ($1, $2, $3)`,
      [schoolA, classA[0].id, subjectA[0].id],
    );
    expect(link.rowCount).toBe(1);

    // Duplicate link → primary key violation.
    const duplicate = await run(
      `INSERT INTO class_subjects (school_id, class_id, subject_id) VALUES ($1, $2, $3)`,
      [schoolA, classA[0].id, subjectA[0].id],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");

    // A subject id from school B cannot be linked to school A's class: the
    // composite FK (school_id, subject_id) has no matching parent row.
    asSchool(schoolB, userB);
    const subjectB = await q<{ id: string }>(
      `INSERT INTO subjects (school_id, name, code) VALUES ($1, 'Science', 'SCI') RETURNING id`,
      [schoolB],
    );
    asSchool(schoolA, userA);
    const cross = await run(
      `INSERT INTO class_subjects (school_id, class_id, subject_id)
       VALUES ($1, $2, $3)`,
      [schoolA, classA[0].id, subjectB[0].id],
    ).catch(pgError);
    expect(cross.code).toBe("23503");
    expect(cross.message).toContain("class_subjects_school_id_subject_id_fkey");

    // Subject codes are unique per school.
    const duplicateSubject = await run(
      `INSERT INTO subjects (school_id, name, code) VALUES ($1, 'Maths', 'MATH')`,
      [schoolA],
    ).catch(pgError);
    expect(duplicateSubject.code).toBe("23505");
  });
});
