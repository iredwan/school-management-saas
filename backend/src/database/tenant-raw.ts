import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { tenantSettings, type TenantCtx } from "./tenant-context.js";

// The only file in the database layer that issues raw SQL (ADR-012, P1-08b).
// `$queryRaw`/`$executeRaw` are NOT covered by the forTenant() query extension
// (measured in the P0-14 spike), so raw access happens exclusively here:
// the leading set_config statement of the tenant transaction and the
// context read-back used by integration tests.

/**
 * Sets the three RFC-style settings the RLS policies read, transaction-local
 * (`set_config(..., true)`), as one statement. Used in two shapes:
 *  - array-form `$transaction([setTenantContext(base, ctx), query(args)])`
 *  - interactive transaction: `await setTenantContext(tx, ctx)`
 */
export function setTenantContext(
  db: Pick<PrismaClient, "$executeRaw">,
  ctx: TenantCtx,
): Prisma.PrismaPromise<number> {
  const [schoolId, userId, platformMode] = tenantSettings(ctx);
  return db.$executeRaw`SELECT set_config('app.current_school_id', ${schoolId}, true),
       set_config('app.current_user_id', ${userId}, true),
       set_config('app.platform_mode', ${platformMode}, true)`;
}

/**
 * Readiness probe: cheap round-trip to the database (`SELECT 1`). Throws when
 * the connection is unavailable. P2-10.
 */
export async function pingDatabase(
  db: Pick<PrismaClient, "$queryRaw">,
): Promise<void> {
  await db.$queryRaw`SELECT 1`;
}

export interface PurgeResult {
  readonly ran: boolean;
  readonly deleted: number;
}

/**
 * Runs the `app.purge_expired()` housekeeping function under a
 * transaction-scoped advisory lock (P2-13): when another run holds the lock
 * this returns `{ ran: false, deleted: 0 }` instead of stacking work. Kept in
 * this file because raw SQL is only allowed here (P1-08b).
 */
export async function tryPurgeExpired(db: PrismaClient): Promise<PurgeResult> {
  return db.$transaction(async (tx) => {
    const lock = await tx.$queryRaw<Array<{ locked: boolean }>>`
      SELECT pg_try_advisory_xact_lock(hashtext('app.purge_expired')) AS locked`;
    if (lock[0]?.locked !== true) return { ran: false, deleted: 0 };
    const result = await tx.$queryRaw<
      Array<{ deleted: bigint | number | null }>
    >`SELECT app.purge_expired() AS deleted`;
    const raw = result[0]?.deleted ?? 0;
    return { ran: true, deleted: Number(raw) };
  });
}

/** The tenant settings active on the current connection/transaction. */
export interface ActiveTenantSettings {
  readonly schoolId: string | null;
  readonly userId: string | null;
  readonly platformMode: boolean;
}

/**
 * Reads back the tenant settings (unset and empty both become null/false).
 * Outside a transaction this must report an empty context — that is the
 * "context is transaction-local, nothing leaks across pooled connections"
 * assertion of the P1-08 integration suite.
 */
export async function currentTenantSettings(
  db: Pick<PrismaClient, "$queryRaw">,
): Promise<ActiveTenantSettings> {
  const rows = await db.$queryRaw<
    Array<{
      school_id: string | null;
      user_id: string | null;
      platform_mode: string | null;
    }>
  >`SELECT current_setting('app.current_school_id', true) AS school_id,
           current_setting('app.current_user_id', true) AS user_id,
           current_setting('app.platform_mode', true) AS platform_mode`;
  const row = rows[0];
  return {
    schoolId: row?.school_id ? row.school_id : null,
    userId: row?.user_id ? row.user_id : null,
    platformMode: row?.platform_mode === "on",
  };
}

/**
 * Pending invitation lookup by token hash (P5-04): calls the SECURITY DEFINER
 * function `app.find_invitation(bytea)` (05_Schema §2.3/§5), which is the only
 * way to read an invitation before a tenant context exists. Returns only a
 * pending row (accepted_at AND revoked_at both NULL); the caller checks
 * expiry and that the invitation email matches the accepting user.
 */
export interface FoundInvitation {
  readonly id: string;
  readonly school_id: string;
  readonly email: string;
  readonly role: string;
  readonly invited_by: string;
  readonly expires_at: Date;
  readonly accepted_at: Date | null;
  readonly revoked_at: Date | null;
  readonly created_at: Date;
  readonly school_name: string;
}

export async function findInvitationByTokenHash(
  db: Pick<PrismaClient, "$queryRaw">,
  tokenHash: Uint8Array,
): Promise<FoundInvitation | null> {
  const rows = await db.$queryRaw<FoundInvitation[]>`
    SELECT id, school_id, email, role::text AS role, invited_by, expires_at,
           accepted_at, revoked_at, created_at, school_name
    FROM app.find_invitation(${tokenHash}::bytea)`;
  return rows[0] ?? null;
}

/**
 * Row-locks every active `school_admin` membership of one school for the
 * current transaction (P5-05 last-admin guard). The last-admin guard is a
 * check-then-act rule ("does another active admin remain?" then update), so
 * without a lock two admins demoting/suspending/removing each other
 * concurrently would both see the other and leave the school with zero
 * admins. `SELECT … FOR UPDATE` in a fixed `ORDER BY id` order serialises
 * those transactions (and cannot deadlock on each other).
 *
 * Kept in this file because raw SQL is only allowed here (P1-08b); called
 * inside `PrismaService.tenantTransaction()` so the RLS context is set.
 */
export async function lockActiveAdmins(
  tx: Pick<PrismaClient, "$queryRaw">,
  schoolId: string,
): Promise<string[]> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id
      FROM school_memberships
     WHERE school_id = ${schoolId}::uuid
       AND role = 'school_admin'
       AND status = 'active'
     ORDER BY id
     FOR UPDATE`;
  return rows.map((row) => row.id);
}

/**
 * Transaction-scoped advisory lock helper (TRD §3.5 "jobs are idempotent and
 * use pg_try_advisory_lock"). Returns false when another run holds the lock.
 * Kept in this file because raw SQL is only allowed here (P1-08b).
 */
export async function tryAdvisoryLock(
  tx: Pick<PrismaClient, "$queryRaw">,
  name: string,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ locked: boolean }>>`
    SELECT pg_try_advisory_xact_lock(hashtext(${name})) AS locked`;
  return rows[0]?.locked === true;
}

/**
 * Allocates the next per-school sequential number (P8-02, 05_Schema §3.2):
 * calls `app.next_number(school, key, scope)` inside the caller's tenant
 * transaction so the sequence row is protected by the RLS policies and the
 * `INSERT … ON CONFLICT` update is race-safe. Kept in this file because raw
 * SQL is only allowed here (P1-08b).
 */
/**
 * Opens the published-marks escape hatch for the current transaction (P11-05,
 * 05_Schema §3.8/§5): the `exam_marks_max_check` trigger rejects any write to
 * the marks of a published exam unless `app.allow_published_correction` is
 * `'on'` transaction-locally. Only the correction workflow calls this. Kept
 * in this file because raw SQL is only allowed here (P1-08b).
 */
export async function allowPublishedCorrection(
  tx: Pick<PrismaClient, "$executeRaw">,
): Promise<void> {
  await tx.$executeRaw`SELECT set_config('app.allow_published_correction', 'on', true)`;
}

/** Locks one payment row for the current transaction (P10-04 verify/void). */
export async function lockPaymentRow(
  tx: Pick<PrismaClient, "$queryRaw">,
  paymentId: string,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
  return rows.length === 1;
}

/** Locks invoice rows in a fixed order for the current transaction (P10-04). */
export async function lockInvoiceRows(
  tx: Pick<PrismaClient, "$queryRaw">,
  invoiceIds: readonly string[],
): Promise<string[]> {
  if (invoiceIds.length === 0) return [];
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM student_invoices
     WHERE id = ANY(${[...invoiceIds]}::uuid[])
     ORDER BY id
     FOR UPDATE`;
  return rows.map((row) => row.id);
}

export interface InvoiceBalanceRow {
  readonly invoice_id: string;
  readonly payable: string;
  readonly paid: string;
  readonly outstanding: string;
}

/** Reads server-computed balances from the invoice_balances view (P10-01). */
export async function invoiceBalances(
  tx: Pick<PrismaClient, "$queryRaw">,
  invoiceIds: readonly string[],
): Promise<Map<string, InvoiceBalanceRow>> {
  const result = new Map<string, InvoiceBalanceRow>();
  if (invoiceIds.length === 0) return result;
  const rows = await tx.$queryRaw<InvoiceBalanceRow[]>`
    SELECT invoice_id, payable::text AS payable, paid::text AS paid,
           outstanding::text AS outstanding
      FROM invoice_balances
     WHERE invoice_id = ANY(${[...invoiceIds]}::uuid[])`;
  for (const row of rows) result.set(row.invoice_id, row);
  return result;
}

/** Reads unallocated credit per payment from the payment_unallocated view. */
export async function paymentUnallocatedMap(
  tx: Pick<PrismaClient, "$queryRaw">,
  paymentIds: readonly string[],
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (paymentIds.length === 0) return result;
  const rows = await tx.$queryRaw<
    Array<{ payment_id: string; unallocated: string }>
  >`
    SELECT payment_id, unallocated::text AS unallocated
      FROM payment_unallocated
     WHERE payment_id = ANY(${[...paymentIds]}::uuid[])`;
  for (const row of rows) result.set(row.payment_id, row.unallocated);
  return result;
}

export async function nextNumber(
  tx: Pick<PrismaClient, "$queryRaw">,
  schoolId: string,
  key: string,
  scope: string,
): Promise<number> {
  const rows = await tx.$queryRaw<Array<{ value: bigint | number | null }>>`
    SELECT app.next_number(${schoolId}::uuid, ${key}::text, ${scope}::text) AS value`;
  return Number(rows[0]?.value ?? 0);
}

/**
 * Total outstanding dues across the caller's tenant (P12-03 dashboard card).
 * Reads the `invoice_balances` view (security_invoker → RLS applies) inside a
 * tenant transaction; returns a decimal string (money never as a float).
 */
export async function outstandingDuesTotal(
  tx: Pick<PrismaClient, "$queryRaw">,
): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ total: string }>>`
    SELECT COALESCE(SUM(outstanding), 0)::text AS total FROM invoice_balances`;
  return rows[0]?.total ?? "0";
}

export interface FeeCollectionReportRow {
  readonly student_id: string;
  readonly student_code: string;
  readonly full_name: string;
  readonly class_name: string | null;
  readonly section_name: string | null;
  readonly invoiced: string;
  readonly paid: string;
  readonly outstanding: string;
}

/**
 * Fee collection & outstanding report rows (P13-01, US-063): one row per
 * student with server-computed invoiced/paid/outstanding totals read from the
 * `invoice_balances` view (security_invoker → RLS applies inside the tenant
 * transaction). Filters are applied in SQL; NULL parameters mean "no filter".
 * Teacher scope is expressed as the assigned (year, class) sets. Kept in this
 * file because raw SQL is only allowed here (P1-08b).
 */
export async function feeCollectionReportRows(
  tx: Pick<PrismaClient, "$queryRaw">,
  args: {
    readonly academicYearId: string | null;
    readonly classId: string | null;
    readonly sectionId: string | null;
    readonly fromDate: string | null;
    readonly toDate: string | null;
    readonly scopeYears: readonly string[] | null;
    readonly scopeClasses: readonly string[] | null;
  },
): Promise<FeeCollectionReportRow[]> {
  const years = args.scopeYears === null ? null : [...args.scopeYears];
  const classes = args.scopeClasses === null ? null : [...args.scopeClasses];
  return tx.$queryRaw<FeeCollectionReportRow[]>`
    SELECT s.id AS student_id,
           s.student_code,
           s.full_name,
           c.name AS class_name,
           sec.name AS section_name,
           COALESCE(SUM(ib.payable), 0)::text AS invoiced,
           COALESCE(SUM(ib.paid), 0)::text AS paid,
           COALESCE(SUM(ib.outstanding), 0)::text AS outstanding
      FROM student_invoices i
      JOIN invoice_balances ib
        ON ib.invoice_id = i.id AND ib.school_id = i.school_id
      JOIN students s ON s.id = i.student_id AND s.school_id = i.school_id
      LEFT JOIN student_enrollments e
        ON e.id = i.enrollment_id AND e.school_id = i.school_id
      LEFT JOIN classes c ON c.id = e.class_id AND c.school_id = e.school_id
      LEFT JOIN sections sec
        ON sec.id = e.section_id AND sec.school_id = e.school_id
     WHERE i.status <> 'void'
       AND (${args.academicYearId}::uuid IS NULL OR i.academic_year_id = ${args.academicYearId}::uuid)
       AND (${args.classId}::uuid IS NULL OR e.class_id = ${args.classId}::uuid)
       AND (${args.sectionId}::uuid IS NULL OR e.section_id = ${args.sectionId}::uuid)
       AND (${args.fromDate}::date IS NULL OR i.due_date >= ${args.fromDate}::date)
       AND (${args.toDate}::date IS NULL OR i.due_date <= ${args.toDate}::date)
       AND (${years}::uuid[] IS NULL OR (e.academic_year_id = ANY(${years}::uuid[]) AND e.class_id = ANY(${classes}::uuid[])))
     GROUP BY s.id, s.student_code, s.full_name, c.name, sec.name
     ORDER BY s.full_name ASC, s.id ASC`;
}
