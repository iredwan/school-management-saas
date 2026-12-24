import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// P10-01 integration tests: real PostgreSQL behaviour of the fees & payments
// models (05_Schema.md §3.7) — NULLS NOT DISTINCT fee-structure slot, the
// generated-invoice partial unique, discount/waiver/verifier/void CHECKs,
// cross-school composite FKs, RLS isolation, the two views and the DELETE
// revocation for the runtime role sms_app.

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../../../.env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL must be set for the fee-models test");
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

async function runOn(
  p: pg.Pool,
  text: string,
  values?: unknown[],
): Promise<pg.QueryResult> {
  const client = await p.connect();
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

async function run(text: string, values?: unknown[]): Promise<pg.QueryResult> {
  return runOn(pool, text, values);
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
    [`p1001-${label}-${runId}@example.test`, "P10-01 Integration User"],
  );
  return rows[0]!.id;
}

async function createSchool(ownerId: string, name: string): Promise<string> {
  const id = randomUUID();
  slugCounter += 1;
  tenant = { schoolId: id, userId: ownerId, platformMode: false };
  await run(
    `INSERT INTO schools (id, name, slug, created_by) VALUES ($1, $2, $3, $4)`,
    [id, name, `p1001-${runId}-${slugCounter}`, ownerId],
  );
  return id;
}

interface Structure {
  yearId: string;
  classId: string;
  sectionId: string;
  studentId: string;
  enrollmentId: string;
  feeTypeId: string;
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
    [schoolId, klass[0]!.id],
  );
  const student = await q<{ id: string }>(
    `INSERT INTO students (school_id, student_code, full_name, date_of_birth)
     VALUES ($1, $2, 'Fee Student', '2015-05-10') RETURNING id`,
    [schoolId, `FEE-STU-${label}`],
  );
  const enrollment = await q<{ id: string }>(
    `INSERT INTO student_enrollments
       (school_id, student_id, academic_year_id, class_id, section_id, roll_no)
     VALUES ($1, $2, $3, $4, $5, 1) RETURNING id`,
    [schoolId, student[0]!.id, year[0]!.id, klass[0]!.id, section[0]!.id],
  );
  const feeType = await q<{ id: string }>(
    `INSERT INTO fee_types (school_id, name, code) VALUES ($1, 'Tuition', 'TUITION') RETURNING id`,
    [schoolId],
  );
  return {
    yearId: year[0]!.id,
    classId: klass[0]!.id,
    sectionId: section[0]!.id,
    studentId: student[0]!.id,
    enrollmentId: enrollment[0]!.id,
    feeTypeId: feeType[0]!.id,
  };
}

async function createStructureRow(
  schoolId: string,
  structure: Structure,
  label: string,
  overrides: {
    classId?: string | null;
    amount?: string;
    frequency?: string;
  } = {},
): Promise<string> {
  const rows = await q<{ id: string }>(
    `INSERT INTO fee_structures
       (school_id, academic_year_id, class_id, fee_type_id, amount, frequency)
     VALUES ($1, $2, $3, $4, $5, $6::fee_frequency) RETURNING id`,
    [
      schoolId,
      structure.yearId,
      overrides.classId === undefined ? structure.classId : overrides.classId,
      structure.feeTypeId,
      overrides.amount ?? "1000.00",
      overrides.frequency ?? "monthly",
    ],
  );
  return rows[0]!.id;
}

async function createInvoice(
  schoolId: string,
  structure: Structure,
  userId: string,
  overrides: {
    invoiceNo?: string;
    feeStructureId?: string | null;
    dueDate?: string;
    amountDue?: string;
    discount?: string;
    waiverReason?: string | null;
  } = {},
): Promise<string> {
  const rows = await q<{ id: string }>(
    `INSERT INTO student_invoices
       (school_id, invoice_no, student_id, enrollment_id, academic_year_id,
        fee_type_id, fee_structure_id, amount_due, discount, waiver_reason,
        due_date, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
    [
      schoolId,
      overrides.invoiceNo ?? `INV-${randomUUID().slice(0, 8)}`,
      structure.studentId,
      structure.enrollmentId,
      structure.yearId,
      structure.feeTypeId,
      overrides.feeStructureId ?? null,
      overrides.amountDue ?? "1000.00",
      overrides.discount ?? "0.00",
      overrides.waiverReason ?? null,
      overrides.dueDate ?? "2026-07-01",
      userId,
    ],
  );
  return rows[0]!.id;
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
  schoolA = await createSchool(userA, "P10-01 School A");
  schoolB = await createSchool(userB, "P10-01 School B");
  structureA = await createStructure(schoolA, userA, "A");
  structureB = await createStructure(schoolB, userB, "B");
});

afterAll(async () => {
  await pool.end();
  await appPool?.end();
});

function asSchool(schoolId: string, userId: string): void {
  tenant = { schoolId, userId, platformMode: false };
}

describe("P10-01: fee structures and generated invoices", () => {
  it("blocks a duplicate fee structure slot, including NULL class", async () => {
    asSchool(schoolA, userA);
    await createStructureRow(schoolA, structureA, "base", { classId: null });

    const duplicate = await run(
      `INSERT INTO fee_structures
         (school_id, academic_year_id, class_id, fee_type_id, amount, frequency)
       VALUES ($1, $2, NULL, $3, 500, 'monthly')`,
      [schoolA, structureA.yearId, structureA.feeTypeId],
    ).catch((error: unknown) => error);
    expect(pgError(duplicate).code).toBe("23505");
    expect(pgError(duplicate).message).toContain(
      "fee_structures_unique_scope_key",
    );

    // A different class is a different slot.
    await createStructureRow(schoolA, structureA, "class");
  });

  it("blocks duplicate generated invoices for the same enrollment/structure/date", async () => {
    asSchool(schoolA, userA);
    const feeStructureId = await createStructureRow(
      schoolA,
      structureA,
      "gen",
      {
        classId: structureA.classId,
        amount: "1200.00",
        frequency: "term",
      },
    );
    await createInvoice(schoolA, structureA, userA, {
      feeStructureId,
      dueDate: "2026-08-01",
    });
    // Same structure + same enrollment + same due date is rejected.
    // Insert a fresh structure slot is impossible for the same tuple; use the
    // same structure id directly.
    const duplicate = await run(
      `INSERT INTO student_invoices
         (school_id, invoice_no, student_id, enrollment_id, academic_year_id,
          fee_type_id, fee_structure_id, amount_due, due_date, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 100, '2026-08-01', $8)`,
      [
        schoolA,
        `INV-DUP-${runId}`,
        structureA.studentId,
        structureA.enrollmentId,
        structureA.yearId,
        structureA.feeTypeId,
        feeStructureId,
        userA,
      ],
    ).catch((error: unknown) => error);
    expect(pgError(duplicate).code).toBe("23505");
    expect(pgError(duplicate).message).toContain(
      "student_invoices_generated_unique_key",
    );
  });

  it("enforces discount ≤ amount_due and waiver/void reason CHECKs", async () => {
    asSchool(schoolA, userA);
    const badDiscount = await createInvoice(schoolA, structureA, userA, {
      amountDue: "100.00",
      discount: "150.00",
    }).catch((error: unknown) => error);
    expect(pgError(badDiscount).code).toBe("23514");
    expect(pgError(badDiscount).message).toContain(
      "student_invoices_discount_check",
    );

    const missingWaiver = await createInvoice(schoolA, structureA, userA, {
      amountDue: "100.00",
      discount: "20.00",
      waiverReason: null,
    }).catch((error: unknown) => error);
    expect(pgError(missingWaiver).code).toBe("23514");
    expect(pgError(missingWaiver).message).toContain(
      "student_invoices_waiver_reason_check",
    );

    const invoiceId = await createInvoice(schoolA, structureA, userA, {
      amountDue: "100.00",
      discount: "20.00",
      waiverReason: "Sibling waiver",
    });
    const voidWithoutReason = await run(
      `UPDATE student_invoices SET status = 'void' WHERE id = $1`,
      [invoiceId],
    ).catch((error: unknown) => error);
    expect(pgError(voidWithoutReason).code).toBe("23514");
    expect(pgError(voidWithoutReason).message).toContain(
      "student_invoices_void_reason_check",
    );
  });
});

describe("P10-01: payments constraints and views", () => {
  it("blocks a self-verification without the override and requires reasons", async () => {
    asSchool(schoolA, userA);
    const payment = await q<{ id: string }>(
      `INSERT INTO payments
         (school_id, receipt_no, student_id, amount, method, paid_on, recorded_by)
       VALUES ($1, $2, $3, 500, 'cash', '2026-07-02', $4) RETURNING id`,
      [schoolA, `RCP-${randomUUID().slice(0, 8)}`, structureA.studentId, userA],
    );
    const selfVerify = await run(
      `UPDATE payments
          SET status = 'verified', verified_by = $2, verified_at = now()
        WHERE id = $1`,
      [payment[0]!.id, userA],
    ).catch((error: unknown) => error);
    expect(pgError(selfVerify).code).toBe("23514");
    expect(pgError(selfVerify).message).toContain("payments_verifier_check");

    const zeroAmount = await run(
      `INSERT INTO payments
         (school_id, receipt_no, student_id, amount, method, paid_on, recorded_by)
       VALUES ($1, $2, $3, 0, 'cash', '2026-07-02', $4)`,
      [schoolA, `RCP-Z-${runId}`, structureA.studentId, userA],
    ).catch((error: unknown) => error);
    expect(pgError(zeroAmount).code).toBe("23514");
    expect(pgError(zeroAmount).message).toContain("payments_amount_check");
  });

  it("computes invoice_balances and payment_unallocated from verified payments", async () => {
    asSchool(schoolA, userA);
    const invoiceId = await createInvoice(schoolA, structureA, userA, {
      amountDue: "1000.00",
      discount: "100.00",
      waiverReason: "Staff ward",
    });
    const recorded = await q<{ id: string }>(
      `INSERT INTO payments
         (school_id, receipt_no, student_id, amount, method, paid_on, recorded_by)
       VALUES ($1, $2, $3, 600, 'bank', '2026-07-03', $4) RETURNING id`,
      [schoolA, `RCP-V-${runId}`, structureA.studentId, userA],
    );
    await run(
      `INSERT INTO payment_allocations (school_id, payment_id, invoice_id, amount, created_by)
       VALUES ($1, $2, $3, 400, $4)`,
      [schoolA, recorded[0]!.id, invoiceId, userA],
    );
    // Recorded payment does not count toward paid.
    let balance = await q<{
      payable: string;
      paid: string;
      outstanding: string;
    }>(
      `SELECT payable, paid, outstanding FROM invoice_balances WHERE invoice_id = $1`,
      [invoiceId],
    );
    expect(Number(balance[0]!.paid)).toBe(0);
    expect(Number(balance[0]!.outstanding)).toBe(900);

    await run(
      `UPDATE payments SET status = 'verified', verified_by = $2, verified_at = now() WHERE id = $1`,
      [recorded[0]!.id, userB],
    );
    balance = await q<{ payable: string; paid: string; outstanding: string }>(
      `SELECT payable, paid, outstanding FROM invoice_balances WHERE invoice_id = $1`,
      [invoiceId],
    );
    expect(Number(balance[0]!.payable)).toBe(900);
    expect(Number(balance[0]!.paid)).toBe(400);
    expect(Number(balance[0]!.outstanding)).toBe(500);

    const unallocated = await q<{ unallocated: string }>(
      `SELECT unallocated FROM payment_unallocated WHERE payment_id = $1`,
      [recorded[0]!.id],
    );
    expect(Number(unallocated[0]!.unallocated)).toBe(200);
  });
});

describe("P10-01: tenant isolation and delete revocation", () => {
  it("rejects cross-school references and hides other tenants' rows", async () => {
    asSchool(schoolA, userA);
    const invoiceA = await createInvoice(schoolA, structureA, userA);
    asSchool(schoolB, userB);
    const hidden = await q<{ id: string }>(
      `SELECT id FROM student_invoices WHERE id = $1`,
      [invoiceA],
    );
    expect(hidden).toHaveLength(0);

    asSchool(schoolA, userA);
    const foreignReference = await run(
      `INSERT INTO payments
         (school_id, receipt_no, student_id, amount, method, paid_on, recorded_by)
       VALUES ($1, $2, $3, 100, 'cash', '2026-07-02', $4)`,
      [schoolA, `RCP-X-${runId}`, structureB.studentId, userA],
    ).catch((error: unknown) => error);
    expect(["42501", "23503"]).toContain(pgError(foreignReference).code);
  });

  it("denies DELETE on finance tables to the runtime role sms_app", async () => {
    if (appPool === null) return;
    asSchool(schoolA, userA);
    const invoiceId = await createInvoice(schoolA, structureA, userA);
    const deleteAttemptOn = async (
      text: string,
      values: unknown[],
    ): Promise<{ code?: string; message: string }> => {
      const error = await runOn(appPool, text, values).catch(
        (err: unknown) => err,
      );
      return error instanceof Error
        ? { code: pgError(error).code, message: pgError(error).message }
        : { message: "" };
    };
    const invoiceDelete = await deleteAttemptOn(
      `DELETE FROM student_invoices WHERE id = $1`,
      [invoiceId],
    );
    expect(invoiceDelete.code).toBe("42501");
    const paymentDelete = await deleteAttemptOn(
      `DELETE FROM payments WHERE school_id = $1`,
      [schoolA],
    );
    expect(paymentDelete.code).toBe("42501");
    const allocationDelete = await deleteAttemptOn(
      `DELETE FROM payment_allocations WHERE school_id = $1`,
      [schoolA],
    );
    expect(allocationDelete.code).toBe("42501");
  });
});
