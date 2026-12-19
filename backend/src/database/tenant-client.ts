import type { PrismaClient } from "../generated/prisma/client.js";
import type { TenantCtx } from "./tenant-context.js";
import { setTenantContext } from "./tenant-raw.js";

/**
 * Tenant-scoped view of the Prisma client (TRD §3.4, ADR-012 §7): every model
 * operation is wrapped in a transaction that first sets the RLS context with
 * the array-form batch `[set_config, query]`. `set_config(..., true)` is
 * transaction-local, so a pooled connection never leaks a tenant after the
 * call returns. With an empty context the policies match no rows (fail-closed).
 *
 * Raw SQL is NOT covered by this extension — use `tenantTransaction()` for
 * anything that needs `$queryRaw`/`$executeRaw` (see tenant-raw.ts).
 */
export function forTenant(base: PrismaClient, ctx: TenantCtx) {
  return base.$extends({
    name: "tenant-rls",
    query: {
      $allModels: {
        async $allOperations({ args, query }) {
          const [, result] = await base.$transaction([
            setTenantContext(base, ctx),
            query(args),
          ]);
          return result;
        },
      },
    },
  });
}

export type TenantClient = ReturnType<typeof forTenant>;
