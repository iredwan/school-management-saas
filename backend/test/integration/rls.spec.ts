import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// P1-07 integration tests: the mandatory RLS checks of 05_Schema.md §2.4
// (items 1-3) plus the special policies of §2.3, exercised as the runtime role
// sms_app (the role every production query uses). Requires two connections to
// the SAME migrated throwaway database:
//   DATABASE_URL         -> sms_owner (fixtures / catalog inspection)
//   SMS_APP_DATABASE_URL -> sms_app   (isolation probes)

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../../../.env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl) {
  throw new Error("DATABASE_URL must be set for the RLS integration tests");
}
if (!appUrl) {
  throw new Error(
    "SMS_APP_DATABASE_URL must be set (same database as DATABASE_URL, connected as sms_app)",
  );
}

const ownerPool = new pg.Pool({ connectionString: ownerUrl });
const appPool = new pg.Pool({ connectionString: appUrl });

interface Ctx {
  schoolId?: string;
  userId?: string;
  platformMode?: boolean;
}

const SET_CTX = `SELECT set_config('app.current_school_id', $1, true),
                        set_config('app.current_user_id', $2, true),
                        set_config('app.platform_mode', $3, true)`;

async function runAs(
  pool: pg.Pool,
  ctx: Ctx,
  text: string,
  values?: unknown[],
): Promise<pg.QueryResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(SET_CTX, [
      ctx.schoolId ?? "",
      ctx.userId ?? "",
      ctx.platformMode ? "on" : "off",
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

async function ownerQ<T extends pg.QueryResultRow>(
  ctx: Ctx,
  text: string,
  values?: unknown[],
): Promise<T[]> {
  const result = await runAs(ownerPool, ctx, text, values);
  return result.rows as T[];
}

async function appQ<T extends pg.QueryResultRow>(
  ctx: Ctx,
  text: string,
  values?: unknown[],
): Promise<T[]> {
  const result = await runAs(appPool, ctx, text, values);
  return result.rows as T[];
}

function pgError(error: unknown): { code?: string; message: string } {
  const err = error as { code?: string; message?: string };
  return { code: err.code, message: err.message ?? String(error) };
}

async function countRows(
  ctx: Ctx,
  table: string,
  where = "",
  values: unknown[] = [],
): Promise<number> {
  const rows = await appQ<{ count: number }>(
    ctx,
    `SELECT count(*)::int AS count FROM ${table} ${where}`,
    values,
  );
  return rows[0]?.count ?? -1;
}

// Every table that carries a school_id, plus schools itself (whose identity
// column is id). Kept as a literal list so a new tenant table without RLS
// fails the inventory test instead of being silently skipped.
const TENANT_TABLES = [
  { table: "academic_years", col: "school_id" },
  { table: "admission_applications", col: "school_id" },
  { table: "attendance_records", col: "school_id" },
  { table: "attendance_sessions", col: "school_id" },
  { table: "audit_logs", col: "school_id" },
  { table: "class_subjects", col: "school_id" },
  { table: "classes", col: "school_id" },
  { table: "exam_marks", col: "school_id" },
  { table: "exam_results", col: "school_id" },
  { table: "exam_subjects", col: "school_id" },
  { table: "exams", col: "school_id" },
  { table: "fee_structures", col: "school_id" },
  { table: "fee_types", col: "school_id" },
  { table: "file_asset_variants", col: "school_id" },
  { table: "file_assets", col: "school_id" },
  { table: "grading_scale_bands", col: "school_id" },
  { table: "grading_scales", col: "school_id" },
  { table: "guardians", col: "school_id" },
  { table: "idempotency_keys", col: "school_id" },
  { table: "notice_audience", col: "school_id" },
  { table: "notice_reads", col: "school_id" },
  { table: "notices", col: "school_id" },
  { table: "number_sequences", col: "school_id" },
  { table: "payment_allocations", col: "school_id" },
  { table: "payments", col: "school_id" },
  { table: "promotion_run_items", col: "school_id" },
  { table: "promotion_runs", col: "school_id" },
  { table: "report_exports", col: "school_id" },
  { table: "result_corrections", col: "school_id" },
  { table: "school_memberships", col: "school_id" },
  { table: "school_settings", col: "school_id" },
  { table: "schools", col: "id" },
  { table: "sections", col: "school_id" },
  { table: "student_enrollments", col: "school_id" },
  { table: "student_guardians", col: "school_id" },
  { table: "student_invoices", col: "school_id" },
  { table: "students", col: "school_id" },
  { table: "subjects", col: "school_id" },
  { table: "teacher_assignments", col: "school_id" },
  { table: "teachers", col: "school_id" },
  { table: "user_invitations", col: "school_id" },
] as const;

const runId = randomUUID().slice(0, 8);

interface Fixture {
  userA: string;
  userB: string;
  schoolA: string;
  schoolB: string;
}

const fx: Fixture = {
  userA: "",
  userB: "",
  schoolA: "",
  schoolB: "",
};

const ctxA: Ctx = {};
const ctxB: Ctx = {};

async function createUser(label: string): Promise<string> {
  const rows = await ownerQ<{ id: string }>(
    { platformMode: true },
    `INSERT INTO users (email, name) VALUES ($1, 'RLS Integration User') RETURNING id`,
    [`p107-${label}-${runId}@example.com`],
  );
  return rows[0].id;
}

async function createSchool(
  id: string,
  ownerId: string,
  name: string,
): Promise<void> {
  // Sign-up pattern (§6): the app generates the id and sets it as the tenant
  // context before inserting, so RETURNING sees the new row.
  await ownerQ(
    { schoolId: id, userId: ownerId },
    `INSERT INTO schools (id, name, slug, created_by) VALUES ($1, $2, $3, $4)`,
    [
      id,
      name,
      `p107-${name.toLowerCase().replace(/\s+/g, "-")}-${runId}`,
      ownerId,
    ],
  );
}

beforeAll(async () => {
  const owner = await ownerQ<{ current_user: string }>(
    {},
    `SELECT current_user`,
  );
  expect(owner[0].current_user).toBe("sms_owner");

  fx.userA = await createUser("school-a-admin");
  fx.userB = await createUser("school-b-admin");
  fx.schoolA = randomUUID();
  fx.schoolB = randomUUID();
  await createSchool(fx.schoolA, fx.userA, "RLS School A");
  await createSchool(fx.schoolB, fx.userB, "RLS School B");
  ctxA.schoolId = fx.schoolA;
  ctxA.userId = fx.userA;
  ctxB.schoolId = fx.schoolB;
  ctxB.userId = fx.userB;

  // One row per tenant table and school (plus a platform-level audit row).
  await ownerQ(ctxA, `INSERT INTO school_settings (school_id) VALUES ($1)`, [
    fx.schoolA,
  ]);
  await ownerQ(ctxB, `INSERT INTO school_settings (school_id) VALUES ($1)`, [
    fx.schoolB,
  ]);
  await ownerQ(
    ctxA,
    `INSERT INTO school_memberships (school_id, user_id, role) VALUES ($1, $2, 'school_admin')`,
    [fx.schoolA, fx.userA],
  );
  await ownerQ(
    ctxB,
    `INSERT INTO school_memberships (school_id, user_id, role) VALUES ($1, $2, 'teacher')`,
    [fx.schoolB, fx.userB],
  );
  await ownerQ(
    ctxA,
    `INSERT INTO user_invitations (school_id, email, role, token_hash, invited_by, expires_at)
     VALUES ($1, $2, 'teacher', $3, $4, now() + interval '72 hours')`,
    [
      fx.schoolA,
      `p107-invite-a-${runId}@example.com`,
      Buffer.from(`p107-invite-a-${runId}`),
      fx.userA,
    ],
  );
  await ownerQ(
    ctxB,
    `INSERT INTO user_invitations (school_id, email, role, token_hash, invited_by, expires_at)
     VALUES ($1, $2, 'teacher', $3, $4, now() + interval '72 hours')`,
    [
      fx.schoolB,
      `p107-invite-b-${runId}@example.com`,
      Buffer.from(`p107-invite-b-${runId}`),
      fx.userB,
    ],
  );
  await ownerQ(
    ctxA,
    `INSERT INTO number_sequences (school_id, key, scope) VALUES ($1, 'receipt', '2026')`,
    [fx.schoolA],
  );
  await ownerQ(
    ctxB,
    `INSERT INTO number_sequences (school_id, key, scope) VALUES ($1, 'receipt', '2026')`,
    [fx.schoolB],
  );
  await ownerQ(
    ctxA,
    `INSERT INTO idempotency_keys (school_id, user_id, endpoint, key, request_hash, expires_at)
     VALUES ($1, $2, 'POST /payments', 'rls-key', $3, now() + interval '24 hours')`,
    [fx.schoolA, fx.userA, Buffer.from(`p107-hash-a-${runId}`)],
  );
  await ownerQ(
    ctxB,
    `INSERT INTO idempotency_keys (school_id, user_id, endpoint, key, request_hash, expires_at)
     VALUES ($1, $2, 'POST /payments', 'rls-key', $3, now() + interval '24 hours')`,
    [fx.schoolB, fx.userB, Buffer.from(`p107-hash-b-${runId}`)],
  );
  await ownerQ(
    ctxA,
    `INSERT INTO report_exports (school_id, requested_by, report_type, filters)
     VALUES ($1, $2, 'students', '{}'::jsonb)`,
    [fx.schoolA, fx.userA],
  );
  await ownerQ(
    ctxB,
    `INSERT INTO report_exports (school_id, requested_by, report_type, filters)
     VALUES ($1, $2, 'students', '{}'::jsonb)`,
    [fx.schoolB, fx.userB],
  );
  // P6-01: one file asset + one variant per school (05_Schema §3.10).
  const fileA = await ownerQ<{ id: string }>(
    ctxA,
    `INSERT INTO file_assets (school_id, storage_key, mime_type, bytes, checksum_sha256, kind, uploaded_by)
     VALUES ($1, $2, 'application/pdf', 1024, $3, 'other', $4) RETURNING id`,
    [fx.schoolA, `rls-file-a-${runId}`, Buffer.from(`p6-a-${runId}`), fx.userA],
  );
  await ownerQ(
    ctxA,
    `INSERT INTO file_asset_variants (school_id, file_id, label, storage_key, bytes, width, height)
     VALUES ($1, $2, '96', $3, 256, 96, 96)`,
    [fx.schoolA, fileA[0].id, `rls-variant-a-${runId}`],
  );
  const fileB = await ownerQ<{ id: string }>(
    ctxB,
    `INSERT INTO file_assets (school_id, storage_key, mime_type, bytes, checksum_sha256, kind, uploaded_by)
     VALUES ($1, $2, 'application/pdf', 1024, $3, 'other', $4) RETURNING id`,
    [fx.schoolB, `rls-file-b-${runId}`, Buffer.from(`p6-b-${runId}`), fx.userB],
  );
  await ownerQ(
    ctxB,
    `INSERT INTO file_asset_variants (school_id, file_id, label, storage_key, bytes, width, height)
     VALUES ($1, $2, '96', $3, 256, 96, 96)`,
    [fx.schoolB, fileB[0].id, `rls-variant-b-${runId}`],
  );
  // P7-01: one academic year, class, section, subject and class-subject link
  // per school (05_Schema §3.3).
  const academicSeed: Array<{
    ctx: Ctx;
    schoolId: string;
  }> = [];
  academicSeed.push({ ctx: ctxA, schoolId: fx.schoolA });
  academicSeed.push({ ctx: ctxB, schoolId: fx.schoolB });
  const structureSeed: Array<{
    ctx: Ctx;
    schoolId: string;
    userId: string;
    suffix: string;
  }> = [
    { ctx: ctxA, schoolId: fx.schoolA, userId: fx.userA, suffix: "a" },
    { ctx: ctxB, schoolId: fx.schoolB, userId: fx.userB, suffix: "b" },
  ];
  for (const seed of structureSeed) {
    const yearRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO academic_years (school_id, name, starts_on, ends_on, is_current)
       VALUES ($1, $2, '2026-01-01', '2026-12-31', true) RETURNING id`,
      [seed.schoolId, `P7 Year ${seed.suffix}`],
    );
    const classRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO classes (school_id, name, code) VALUES ($1, 'Class 6', 'C6') RETURNING id`,
      [seed.schoolId],
    );
    const sectionRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO sections (school_id, class_id, name, capacity)
       VALUES ($1, $2, 'A', 40) RETURNING id`,
      [seed.schoolId, classRow[0].id],
    );
    const subjectRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO subjects (school_id, name, code) VALUES ($1, 'Mathematics', 'MATH') RETURNING id`,
      [seed.schoolId],
    );
    await ownerQ(
      seed.ctx,
      `INSERT INTO class_subjects (school_id, class_id, subject_id)
       VALUES ($1, $2, $3)`,
      [seed.schoolId, classRow[0].id, subjectRow[0].id],
    );

    // P8-01: one row per people/admission/promotion table and school
    // (05_Schema §3.4/§3.5).
    const studentRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO students (school_id, student_code, full_name, date_of_birth)
       VALUES ($1, $2, 'RLS Student', '2015-05-10') RETURNING id`,
      [seed.schoolId, `RLS-STU-${seed.suffix}`],
    );
    const guardianRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO guardians (school_id, full_name, phone)
       VALUES ($1, 'RLS Guardian', '01700000000') RETURNING id`,
      [seed.schoolId],
    );
    await ownerQ(
      seed.ctx,
      `INSERT INTO student_guardians (school_id, student_id, guardian_id, relation, is_primary)
       VALUES ($1, $2, $3, 'guardian', true)`,
      [seed.schoolId, studentRow[0].id, guardianRow[0].id],
    );
    const enrollmentRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO student_enrollments (school_id, student_id, academic_year_id, class_id, section_id, roll_no)
       VALUES ($1, $2, $3, $4, $5, 1) RETURNING id`,
      [
        seed.schoolId,
        studentRow[0].id,
        yearRow[0].id,
        classRow[0].id,
        sectionRow[0].id,
      ],
    );
    const teacherRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO teachers (school_id, employee_code, full_name)
       VALUES ($1, 'EMP-001', 'RLS Teacher') RETURNING id`,
      [seed.schoolId],
    );
    await ownerQ(
      seed.ctx,
      `INSERT INTO teacher_assignments (school_id, teacher_id, academic_year_id, class_id, section_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        seed.schoolId,
        teacherRow[0].id,
        yearRow[0].id,
        classRow[0].id,
        sectionRow[0].id,
      ],
    );
    await ownerQ(
      seed.ctx,
      `INSERT INTO admission_applications
         (school_id, application_no, applicant_name, guardian_name, guardian_phone,
          target_academic_year_id, target_class_id, created_by)
       VALUES ($1, $2, 'RLS Applicant', 'RLS Guardian', '01700000000', $3, $4, $5)`,
      [
        seed.schoolId,
        `RLS-APP-${seed.suffix}`,
        yearRow[0].id,
        classRow[0].id,
        seed.userId,
      ],
    );
    const runRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO promotion_runs
         (school_id, from_academic_year_id, to_academic_year_id, from_class_id,
          to_class_id, status, created_by)
       VALUES ($1, $2, $2, $3, $3, 'executed', $4) RETURNING id`,
      [seed.schoolId, yearRow[0].id, classRow[0].id, seed.userId],
    );
    await ownerQ(
      seed.ctx,
      `INSERT INTO promotion_run_items
         (school_id, run_id, student_id, from_enrollment_id, outcome)
       VALUES ($1, $2, $3, $4, 'promoted')`,
      [seed.schoolId, runRow[0].id, studentRow[0].id, enrollmentRow[0].id],
    );

    // P9-01: one attendance session and record per school (05_Schema §3.6).
    const attendanceSessionRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO attendance_sessions
         (school_id, academic_year_id, class_id, section_id, session_date, taken_by)
       VALUES ($1, $2, $3, $4, '2026-06-01', $5) RETURNING id`,
      [
        seed.schoolId,
        yearRow[0].id,
        classRow[0].id,
        sectionRow[0].id,
        seed.userId,
      ],
    );
    await ownerQ(
      seed.ctx,
      `INSERT INTO attendance_records
         (school_id, session_id, student_id, enrollment_id, status, marked_by)
       VALUES ($1, $2, $3, $4, 'present', $5)`,
      [
        seed.schoolId,
        attendanceSessionRow[0].id,
        studentRow[0].id,
        enrollmentRow[0].id,
        seed.userId,
      ],
    );

    // P10-01: one fee type, structure, invoice, payment and allocation per
    // school (05_Schema §3.7).
    const feeTypeRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO fee_types (school_id, name, code) VALUES ($1, 'Tuition', 'TUITION') RETURNING id`,
      [seed.schoolId],
    );
    const feeStructureRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO fee_structures
         (school_id, academic_year_id, class_id, fee_type_id, amount, frequency)
       VALUES ($1, $2, $3, $4, 1000, 'monthly') RETURNING id`,
      [seed.schoolId, yearRow[0].id, classRow[0].id, feeTypeRow[0].id],
    );
    const invoiceRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO student_invoices
         (school_id, invoice_no, student_id, enrollment_id, academic_year_id,
          fee_type_id, fee_structure_id, amount_due, due_date, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 1000, '2026-07-01', $8) RETURNING id`,
      [
        seed.schoolId,
        `INV-${seed.suffix}`,
        studentRow[0].id,
        enrollmentRow[0].id,
        yearRow[0].id,
        feeTypeRow[0].id,
        feeStructureRow[0].id,
        seed.userId,
      ],
    );
    const paymentRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO payments
         (school_id, receipt_no, student_id, amount, method, paid_on, recorded_by)
       VALUES ($1, $2, $3, 500, 'cash', '2026-07-02', $4) RETURNING id`,
      [seed.schoolId, `RCP-${seed.suffix}`, studentRow[0].id, seed.userId],
    );
    await ownerQ(
      seed.ctx,
      `INSERT INTO payment_allocations
         (school_id, payment_id, invoice_id, amount, created_by)
       VALUES ($1, $2, $3, 500, $4)`,
      [seed.schoolId, paymentRow[0].id, invoiceRow[0].id, seed.userId],
    );

    // P11-01: one grading scale + band, exam, exam subject, mark, result and
    // correction per school (05_Schema §3.8).
    const scaleRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO grading_scales (school_id, name, is_default)
       VALUES ($1, 'RLS Scale', true) RETURNING id`,
      [seed.schoolId],
    );
    await ownerQ(
      seed.ctx,
      `INSERT INTO grading_scale_bands
         (school_id, scale_id, min_percent, max_percent, grade_label, grade_point, is_pass)
       VALUES ($1, $2, 0, 100, 'A+', 5.00, true)`,
      [seed.schoolId, scaleRow[0].id],
    );
    const examRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO exams
         (school_id, academic_year_id, class_id, name, grading_scale_id, starts_on, ends_on)
       VALUES ($1, $2, $3, 'RLS Exam', $4, '2026-06-01', '2026-06-10') RETURNING id`,
      [seed.schoolId, yearRow[0].id, classRow[0].id, scaleRow[0].id],
    );
    const examSubjectRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO exam_subjects (school_id, exam_id, subject_id, max_marks, pass_marks)
       VALUES ($1, $2, $3, 100, 33) RETURNING id`,
      [seed.schoolId, examRow[0].id, subjectRow[0].id],
    );
    await ownerQ(
      seed.ctx,
      `INSERT INTO exam_marks
         (school_id, exam_subject_id, student_id, enrollment_id, status, marks_obtained, entered_by)
       VALUES ($1, $2, $3, $4, 'present', 75, $5)`,
      [
        seed.schoolId,
        examSubjectRow[0].id,
        studentRow[0].id,
        enrollmentRow[0].id,
        seed.userId,
      ],
    );
    await ownerQ(
      seed.ctx,
      `INSERT INTO exam_results
         (school_id, exam_id, student_id, enrollment_id, total_marks, percentage,
          grade_label, grade_point, is_pass, rank, scale_snapshot)
       VALUES ($1, $2, $3, $4, 75, 75.00, 'A', 4.00, true, 1, '[]'::jsonb)`,
      [seed.schoolId, examRow[0].id, studentRow[0].id, enrollmentRow[0].id],
    );
    await ownerQ(
      seed.ctx,
      `INSERT INTO result_corrections
         (school_id, exam_id, student_id, exam_subject_id, old_status, new_status,
          old_marks, new_marks, reason, corrected_by)
       VALUES ($1, $2, $3, $4, 'present', 'present', 70, 75, 'Recheck after review', $5)`,
      [
        seed.schoolId,
        examRow[0].id,
        studentRow[0].id,
        examSubjectRow[0].id,
        seed.userId,
      ],
    );

    // P12-01: one notice, audience target and read receipt per school
    // (05_Schema §3.9).
    const noticeRow = await ownerQ<{ id: string }>(
      seed.ctx,
      `INSERT INTO notices
         (school_id, title, body, status, audience_type, published_at, published_by, created_by)
       VALUES ($1, 'RLS Notice', 'Body text', 'published', 'roles', now(), $2, $2)
       RETURNING id`,
      [seed.schoolId, seed.userId],
    );
    await ownerQ(
      seed.ctx,
      `INSERT INTO notice_audience (school_id, notice_id, role)
       VALUES ($1, $2, 'teacher')`,
      [seed.schoolId, noticeRow[0].id],
    );
    await ownerQ(
      seed.ctx,
      `INSERT INTO notice_reads (school_id, notice_id, user_id)
       VALUES ($1, $2, $3)`,
      [seed.schoolId, noticeRow[0].id, seed.userId],
    );
  }

  await ownerQ(
    ctxA,
    `INSERT INTO audit_logs (school_id, actor_user_id, action) VALUES ($1, $2, 'student.create')`,
    [fx.schoolA, fx.userA],
  );
  await ownerQ(
    ctxB,
    `INSERT INTO audit_logs (school_id, actor_user_id, action) VALUES ($1, $2, 'student.create')`,
    [fx.schoolB, fx.userB],
  );
  await ownerQ(
    ctxA,
    `INSERT INTO audit_logs (action, request_id) VALUES ('platform.rls_fixture', $1)`,
    [`p107-${runId}`],
  );
});

afterAll(async () => {
  await Promise.all([ownerPool.end(), appPool.end()]);
});

describe("§2.4 #1 — every tenant table has RLS enabled + forced and a policy", () => {
  it("lists exactly the expected tables carrying school_id", async () => {
    const rows = await ownerQ<{ table_name: string }>(
      {},
      `SELECT c.table_name
       FROM information_schema.columns c
       JOIN information_schema.tables t
         ON t.table_schema = c.table_schema AND t.table_name = c.table_name
       WHERE c.table_schema = 'public' AND c.column_name = 'school_id'
         AND t.table_type = 'BASE TABLE'
       ORDER BY c.table_name`,
    );
    const withSchoolId = rows.map((row) => row.table_name);
    const expectedWithSchoolId = TENANT_TABLES.filter(
      (entry) => entry.col === "school_id",
    )
      .map((entry) => entry.table)
      .sort();
    expect(withSchoolId).toEqual(expectedWithSchoolId);
  });

  it("enables AND forces RLS on every tenant table, with tenant_isolation present", async () => {
    for (const { table } of TENANT_TABLES) {
      const flags = await ownerQ<{
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }>(
        {},
        `SELECT relrowsecurity, relforcerowsecurity FROM pg_class
         WHERE oid = $1::regclass`,
        [`public.${table}`],
      );
      expect(flags[0], table).toEqual({
        relrowsecurity: true,
        relforcerowsecurity: true,
      });

      if (table !== "audit_logs") {
        const policy = await ownerQ<{ policyname: string }>(
          {},
          `SELECT policyname FROM pg_policies
           WHERE schemaname = 'public' AND tablename = $1 AND policyname = 'tenant_isolation'`,
          [table],
        );
        expect(policy, `${table} needs a tenant_isolation policy`).toHaveLength(
          1,
        );
      }
    }
  });

  it("keeps the exact policy inventory per table (05_Schema §2.2/§2.3)", async () => {
    const rows = await ownerQ<{
      tablename: string;
      policyname: string;
      cmd: string;
    }>(
      {},
      `SELECT tablename, policyname, cmd FROM pg_policies
       WHERE schemaname = 'public' ORDER BY tablename, policyname`,
    );
    const byTable = new Map<string, string[]>();
    for (const row of rows) {
      const key = `${row.policyname}:${row.cmd}`;
      byTable.set(row.tablename, [...(byTable.get(row.tablename) ?? []), key]);
    }

    for (const table of [
      "school_settings",
      "user_invitations",
      "number_sequences",
      "report_exports",
      "file_assets",
      "file_asset_variants",
      "academic_years",
      "classes",
      "sections",
      "subjects",
      "class_subjects",
      "students",
      "guardians",
      "student_guardians",
      "student_enrollments",
      "teachers",
      "teacher_assignments",
      "admission_applications",
      "promotion_runs",
      "promotion_run_items",
      "attendance_sessions",
      "attendance_records",
      "fee_types",
      "fee_structures",
      "student_invoices",
      "payments",
      "payment_allocations",
      "grading_scales",
      "grading_scale_bands",
      "exams",
      "exam_subjects",
      "exam_marks",
      "exam_results",
      "result_corrections",
      "notices",
      "notice_audience",
      "notice_reads",
    ]) {
      expect(byTable.get(table), table).toEqual([
        "platform_read:SELECT",
        "tenant_isolation:ALL",
      ]);
    }

    // idempotency_keys additionally carries the P2-13 housekeeping policy:
    // DELETE of already-expired rows only (app.purge_expired()).
    expect(byTable.get("idempotency_keys")).toEqual([
      "platform_read:SELECT",
      "purge_expired:DELETE",
      "tenant_isolation:ALL",
    ]);

    // schools: SELECT (own school / membership / platform), INSERT (own
    // created_by), UPDATE (own school / platform); no DELETE policy.
    expect(byTable.get("schools")).toEqual([
      "tenant_insert:INSERT",
      "tenant_isolation:SELECT",
      "tenant_update:UPDATE",
    ]);

    // school_memberships: own memberships visible; platform suspension writes.
    expect(byTable.get("school_memberships")).toEqual([
      "platform_read:SELECT",
      "platform_write:ALL",
      "tenant_isolation:ALL",
    ]);

    // audit_logs: read + append only; no UPDATE/DELETE policy at all.
    expect(byTable.get("audit_logs")).toEqual([
      "audit_logs_insert:INSERT",
      "audit_logs_select:SELECT",
    ]);
  });
});

describe("§2.4 #3 — the runtime role cannot bypass RLS", () => {
  it("sms_app is NOSUPERUSER, NOBYPASSRLS and owns no tables", async () => {
    const role = await ownerQ<{
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
    }>(
      {},
      `SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole
       FROM pg_roles WHERE rolname = 'sms_app'`,
    );
    expect(role[0]).toEqual({
      rolsuper: false,
      rolbypassrls: false,
      rolcreatedb: false,
      rolcreaterole: false,
    });

    const owned = await ownerQ<{ count: number }>(
      {},
      `SELECT count(*)::int AS count
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_roles r ON r.oid = c.relowner
       WHERE r.rolname = 'sms_app' AND n.nspname IN ('public', 'app')`,
    );
    expect(owned[0].count).toBe(0);
  });
});

describe("§2.4 #2 — sms_app is confined to its tenant context", () => {
  it("with school A's context returns only school A rows in every tenant table", async () => {
    for (const { table, col } of TENANT_TABLES) {
      expect(
        await countRows(ctxA, table),
        `${table}: rows visible under school A context`,
      ).toBe(1);
      expect(
        await countRows(ctxA, table, `WHERE ${col} = $1`, [fx.schoolB]),
        `${table}: school B rows visible under school A context`,
      ).toBe(0);
    }
  });

  it("fails closed with no context: every tenant table returns 0 rows", async () => {
    for (const { table } of TENANT_TABLES) {
      expect(await countRows({}, table), `${table} with no context`).toBe(0);
    }
  });

  it("cross-tenant UPDATE and DELETE match 0 rows and leave school B untouched", async () => {
    const snapshot = async (): Promise<Record<string, unknown>> => {
      const [school] = await ownerQ<{ name: string }>(
        ctxB,
        `SELECT name FROM schools WHERE id = $1`,
        [fx.schoolB],
      );
      const [settings] = await ownerQ<{ hours: number }>(
        ctxB,
        `SELECT attendance_edit_window_hours AS hours FROM school_settings WHERE school_id = $1`,
        [fx.schoolB],
      );
      const [membership] = await ownerQ<{ status: string }>(
        ctxB,
        `SELECT status::text AS status FROM school_memberships WHERE school_id = $1`,
        [fx.schoolB],
      );
      const [invitation] = await ownerQ<{ revoked_at: string | null }>(
        ctxB,
        `SELECT revoked_at FROM user_invitations WHERE school_id = $1`,
        [fx.schoolB],
      );
      const [sequence] = await ownerQ<{ next_value: string }>(
        ctxB,
        `SELECT next_value::text AS next_value FROM number_sequences
         WHERE school_id = $1 AND key = 'receipt' AND scope = '2026'`,
        [fx.schoolB],
      );
      const [idem] = await ownerQ<{ status_code: number | null }>(
        ctxB,
        `SELECT status_code FROM idempotency_keys WHERE school_id = $1`,
        [fx.schoolB],
      );
      const [report] = await ownerQ<{ status: string }>(
        ctxB,
        `SELECT status::text AS status FROM report_exports WHERE school_id = $1`,
        [fx.schoolB],
      );
      const [academicYear] = await ownerQ<{ name: string }>(
        ctxB,
        `SELECT name FROM academic_years WHERE school_id = $1`,
        [fx.schoolB],
      );
      const [classRow] = await ownerQ<{ name: string }>(
        ctxB,
        `SELECT name FROM classes WHERE school_id = $1`,
        [fx.schoolB],
      );
      return {
        school: school.name,
        hours: settings.hours,
        membership: membership.status,
        revokedAt: invitation.revoked_at,
        nextValue: sequence.next_value,
        statusCode: idem.status_code,
        exportStatus: report.status,
        academicYear: academicYear.name,
        className: classRow.name,
      };
    };

    const before = await snapshot();
    expect(before).toEqual({
      school: "RLS School B",
      hours: 24,
      membership: "active",
      revokedAt: null,
      nextValue: "1",
      statusCode: null,
      exportStatus: "processing",
      academicYear: "P7 Year b",
      className: "Class 6",
    });

    const attacks: Array<{ table: string; update: string; del: string }> = [
      {
        table: "school_settings",
        update: `UPDATE school_settings SET attendance_edit_window_hours = 999 WHERE school_id = $1`,
        del: `DELETE FROM school_settings WHERE school_id = $1`,
      },
      {
        table: "school_memberships",
        update: `UPDATE school_memberships SET status = 'removed' WHERE school_id = $1`,
        del: `DELETE FROM school_memberships WHERE school_id = $1`,
      },
      {
        table: "user_invitations",
        update: `UPDATE user_invitations SET revoked_at = now() WHERE school_id = $1`,
        del: `DELETE FROM user_invitations WHERE school_id = $1`,
      },
      {
        table: "number_sequences",
        update: `UPDATE number_sequences SET next_value = 99 WHERE school_id = $1`,
        del: `DELETE FROM number_sequences WHERE school_id = $1`,
      },
      {
        table: "idempotency_keys",
        update: `UPDATE idempotency_keys SET status_code = 500 WHERE school_id = $1`,
        del: `DELETE FROM idempotency_keys WHERE school_id = $1`,
      },
      {
        table: "report_exports",
        update: `UPDATE report_exports SET status = 'failed' WHERE school_id = $1`,
        del: `DELETE FROM report_exports WHERE school_id = $1`,
      },
      {
        table: "file_assets",
        update: `UPDATE file_assets SET original_name = 'hijacked' WHERE school_id = $1`,
        del: `DELETE FROM file_assets WHERE school_id = $1`,
      },
      {
        table: "file_asset_variants",
        update: `UPDATE file_asset_variants SET bytes = 1 WHERE school_id = $1`,
        del: `DELETE FROM file_asset_variants WHERE school_id = $1`,
      },
      {
        table: "academic_years",
        update: `UPDATE academic_years SET name = 'Hijacked Year' WHERE school_id = $1`,
        del: `DELETE FROM academic_years WHERE school_id = $1`,
      },
      {
        table: "classes",
        update: `UPDATE classes SET name = 'Hijacked Class' WHERE school_id = $1`,
        del: `DELETE FROM classes WHERE school_id = $1`,
      },
      {
        table: "sections",
        update: `UPDATE sections SET name = 'Hijacked Section' WHERE school_id = $1`,
        del: `DELETE FROM sections WHERE school_id = $1`,
      },
      {
        table: "subjects",
        update: `UPDATE subjects SET name = 'Hijacked Subject' WHERE school_id = $1`,
        del: `DELETE FROM subjects WHERE school_id = $1`,
      },
      {
        table: "class_subjects",
        update: `UPDATE class_subjects SET subject_id = subject_id WHERE school_id = $1`,
        del: `DELETE FROM class_subjects WHERE school_id = $1`,
      },
      {
        table: "students",
        update: `UPDATE students SET full_name = 'Hijacked Student' WHERE school_id = $1`,
        del: `DELETE FROM students WHERE school_id = $1`,
      },
      {
        table: "guardians",
        update: `UPDATE guardians SET full_name = 'Hijacked Guardian' WHERE school_id = $1`,
        del: `DELETE FROM guardians WHERE school_id = $1`,
      },
      {
        table: "student_enrollments",
        update: `UPDATE student_enrollments SET roll_no = 99 WHERE school_id = $1`,
        del: `DELETE FROM student_enrollments WHERE school_id = $1`,
      },
      {
        table: "teachers",
        update: `UPDATE teachers SET full_name = 'Hijacked Teacher' WHERE school_id = $1`,
        del: `DELETE FROM teachers WHERE school_id = $1`,
      },
      {
        table: "teacher_assignments",
        update: `UPDATE teacher_assignments SET is_active = false WHERE school_id = $1`,
        del: `DELETE FROM teacher_assignments WHERE school_id = $1`,
      },
      {
        table: "admission_applications",
        update: `UPDATE admission_applications SET applicant_name = 'Hijacked' WHERE school_id = $1`,
        del: `DELETE FROM admission_applications WHERE school_id = $1`,
      },
      {
        table: "promotion_runs",
        update: `UPDATE promotion_runs SET status = 'failed' WHERE school_id = $1`,
        del: `DELETE FROM promotion_runs WHERE school_id = $1`,
      },
      {
        table: "schools",
        update: `UPDATE schools SET name = 'Hijacked School' WHERE id = $1`,
        del: `DELETE FROM schools WHERE id = $1`,
      },
    ];

    for (const attack of attacks) {
      const update = await runAs(appPool, ctxA, attack.update, [fx.schoolB]);
      expect(update.rowCount, `UPDATE ${attack.table}`).toBe(0);
      const del = await runAs(appPool, ctxA, attack.del, [fx.schoolB]);
      expect(del.rowCount, `DELETE ${attack.table}`).toBe(0);
    }

    expect(await snapshot()).toEqual(before);
  });

  it("rejects cross-tenant INSERT with 42501", async () => {
    const inserts: Array<{ label: string; sql: string; values: unknown[] }> = [
      {
        label: "school_settings",
        sql: `INSERT INTO school_settings (school_id) VALUES ($1)`,
        values: [fx.schoolB],
      },
      {
        label: "school_memberships",
        sql: `INSERT INTO school_memberships (school_id, user_id, role) VALUES ($1, $2, 'teacher')`,
        values: [fx.schoolB, fx.userA],
      },
      {
        label: "user_invitations",
        sql: `INSERT INTO user_invitations (school_id, email, role, token_hash, invited_by, expires_at)
              VALUES ($1, $2, 'teacher', $3, $4, now() + interval '72 hours')`,
        values: [
          fx.schoolB,
          `p107-cross-${runId}@example.com`,
          Buffer.from(`p107-cross-${runId}`),
          fx.userA,
        ],
      },
      {
        label: "number_sequences",
        sql: `INSERT INTO number_sequences (school_id, key) VALUES ($1, 'invoice')`,
        values: [fx.schoolB],
      },
      {
        label: "idempotency_keys",
        sql: `INSERT INTO idempotency_keys (school_id, user_id, endpoint, key, request_hash, expires_at)
              VALUES ($1, $2, 'POST /x', 'cross', $3, now() + interval '24 hours')`,
        values: [fx.schoolB, fx.userA, Buffer.from(`p107-cross-hash-${runId}`)],
      },
      {
        label: "report_exports",
        sql: `INSERT INTO report_exports (school_id, requested_by, report_type, filters)
              VALUES ($1, $2, 'students', '{}'::jsonb)`,
        values: [fx.schoolB, fx.userA],
      },
      {
        label: "audit_logs",
        sql: `INSERT INTO audit_logs (school_id, action) VALUES ($1, 'student.create')`,
        values: [fx.schoolB],
      },
      {
        label: "file_assets",
        sql: `INSERT INTO file_assets (school_id, storage_key, mime_type, bytes, checksum_sha256, kind, uploaded_by)
              VALUES ($1, $2, 'application/pdf', 10, $3, 'other', $4)`,
        values: [
          fx.schoolB,
          `rls-cross-file-${runId}`,
          Buffer.from(`p6-cross-${runId}`),
          fx.userA,
        ],
      },
      {
        label: "academic_years",
        sql: `INSERT INTO academic_years (school_id, name, starts_on, ends_on)
              VALUES ($1, 'Cross Year', '2030-01-01', '2030-12-31')`,
        values: [fx.schoolB],
      },
      {
        label: "classes",
        sql: `INSERT INTO classes (school_id, name, code) VALUES ($1, 'Cross Class', 'XC')`,
        values: [fx.schoolB],
      },
      {
        label: "subjects",
        sql: `INSERT INTO subjects (school_id, name, code) VALUES ($1, 'Cross Subject', 'XS')`,
        values: [fx.schoolB],
      },
      {
        label: "sections",
        sql: `INSERT INTO sections (school_id, class_id, name) VALUES ($1, $2, 'X')`,
        values: [fx.schoolB, randomUUID()],
      },
      {
        label: "class_subjects",
        sql: `INSERT INTO class_subjects (school_id, class_id, subject_id) VALUES ($1, $2, $3)`,
        values: [fx.schoolB, randomUUID(), randomUUID()],
      },
    ];

    for (const probe of inserts) {
      const error = await runAs(appPool, ctxA, probe.sql, probe.values).catch(
        pgError,
      );
      expect(error.code, `cross-tenant INSERT ${probe.label}`).toBe("42501");
    }
  });

  it("app.next_number() rejects another school's context (42501) and works for its own", async () => {
    const cross = await runAs(
      appPool,
      ctxA,
      `SELECT app.next_number($1, 'invoice', '2026')`,
      [fx.schoolB],
    ).catch(pgError);
    expect(cross.code).toBe("42501");

    const own = await appQ<{ n: string }>(
      ctxB,
      `SELECT app.next_number($1, 'invoice', '2026')::text AS n`,
      [fx.schoolB],
    );
    expect(own[0].n).toBe("1");
  });

  it("platform support mode reads every tenant but cannot write tenant data", async () => {
    const platform: Ctx = { platformMode: true };

    expect(await countRows(platform, "schools")).toBeGreaterThanOrEqual(2);
    expect(await countRows(platform, "school_settings")).toBeGreaterThanOrEqual(
      2,
    );
    expect(
      await countRows(
        platform,
        "audit_logs",
        `WHERE school_id IS NULL AND action = 'platform.rls_fixture' AND request_id = $1`,
        [`p107-${runId}`],
      ),
    ).toBe(1);

    const update = await runAs(
      appPool,
      platform,
      `UPDATE school_settings SET attendance_edit_window_hours = 777`,
    );
    expect(update.rowCount).toBe(0);
    const del = await runAs(
      appPool,
      platform,
      `DELETE FROM school_settings WHERE school_id = $1`,
      [fx.schoolA],
    );
    expect(del.rowCount).toBe(0);
    const insert = await runAs(
      appPool,
      platform,
      `INSERT INTO school_settings (school_id) VALUES ($1)`,
      [fx.schoolA],
    ).catch(pgError);
    expect(insert.code).toBe("42501");

    // The Super Admin suspension path has an explicit platform write policy
    // on school_memberships (05_Schema §2.3).
    const suspend = await runAs(
      appPool,
      platform,
      `UPDATE school_memberships SET status = 'suspended' WHERE school_id = $1`,
      [fx.schoolB],
    );
    expect(suspend.rowCount).toBe(1);
    const revert = await ownerQ(
      ctxB,
      `UPDATE school_memberships SET status = 'active' WHERE school_id = $1 RETURNING id`,
      [fx.schoolB],
    );
    expect(revert).toHaveLength(1);
  });

  it("lets a user see only their own memberships and schools before choosing a school", async () => {
    const userOnly: Ctx = { userId: fx.userA };
    expect(
      await countRows(userOnly, "school_memberships", `WHERE user_id = $1`, [
        fx.userA,
      ]),
    ).toBe(1);
    expect(await countRows(userOnly, "school_memberships")).toBe(1);

    const schools = await appQ<{ id: string }>(
      userOnly,
      `SELECT id FROM schools`,
    );
    expect(schools.map((row) => row.id)).toEqual([fx.schoolA]);
  });

  it("lets a sign-up create only a school whose created_by is the acting user", async () => {
    const newUser = await createUser("signup-user");
    const newSchool = randomUUID();
    const rows = await appQ<{ id: string }>(
      { userId: newUser, schoolId: newSchool },
      `INSERT INTO schools (id, name, slug, created_by)
       VALUES ($1, 'Signup School', $2, $3) RETURNING id`,
      [newSchool, `p107-signup-${runId}`, newUser],
    );
    expect(rows[0].id).toBe(newSchool);

    const wrongCreator = await runAs(
      appPool,
      { userId: newUser, schoolId: randomUUID() },
      `INSERT INTO schools (id, name, slug, created_by)
       VALUES ($1, 'Wrong Creator School', $2, $3)`,
      [randomUUID(), `p107-wrong-${runId}`, fx.userA],
    ).catch(pgError);
    expect(wrongCreator.code).toBe("42501");
  });

  it("audit_logs: sms_app may append its own and platform rows, never UPDATE/DELETE", async () => {
    const own = await runAs(
      appPool,
      ctxA,
      `INSERT INTO audit_logs (school_id, actor_user_id, action)
       VALUES ($1, $2, 'payment.verify')`,
      [fx.schoolA, fx.userA],
    );
    expect(own.rowCount).toBe(1);

    const platformRow = await runAs(
      appPool,
      ctxA,
      `INSERT INTO audit_logs (action) VALUES ('platform.tenant_ctx_event')`,
    );
    expect(platformRow.rowCount).toBe(1);

    const update = await runAs(
      appPool,
      ctxA,
      `UPDATE audit_logs SET action = 'audit.tamper' WHERE school_id = $1`,
      [fx.schoolA],
    ).catch(pgError);
    expect(update.code).toBe("42501");

    const del = await runAs(
      appPool,
      ctxA,
      `DELETE FROM audit_logs WHERE school_id = $1`,
      [fx.schoolA],
    ).catch(pgError);
    expect(del.code).toBe("42501");
  });
});
