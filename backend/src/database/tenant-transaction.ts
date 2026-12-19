import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { TenantCtx } from "./tenant-context.js";
import { setTenantContext } from "./tenant-raw.js";

/**
 * Interactive tenant transaction (TRD §3.4, ADR-012 §7): opens ONE interactive
 * transaction, sets the RLS context transaction-locally and then runs `fn`
 * with the transaction client — the only sanctioned way to combine raw SQL
 * with tenant scoping. Everything in `fn` runs in the same transaction, so a
 * thrown error rolls the whole unit back.
 */
export function tenantTransaction<T>(
  base: PrismaClient,
  ctx: TenantCtx,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return base.$transaction(async (tx) => {
    await setTenantContext(tx, ctx);
    return fn(tx);
  });
}
