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
