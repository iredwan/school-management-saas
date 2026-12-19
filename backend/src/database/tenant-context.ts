/**
 * Tenant context for the tenant-scoped Prisma helpers (TRD §3.4,
 * 05_Schema §2.1). `schoolId` is derived from the session by the TenantGuard
 * (P5-02) — never from request input. An absent/empty `schoolId` fails
 * closed: the RLS policies match no rows.
 */
export interface TenantCtx {
  readonly schoolId?: string;
  readonly userId?: string;
  readonly platformMode?: boolean;
}

/**
 * Normalises a context into the three `set_config` values used by both the
 * `forTenant()` extension and `tenantTransaction()`.
 */
export function tenantSettings(
  ctx: TenantCtx,
): readonly [schoolId: string, userId: string, platformMode: "on" | "off"] {
  return [
    ctx.schoolId ?? "",
    ctx.userId ?? "",
    ctx.platformMode ? "on" : "off",
  ];
}
