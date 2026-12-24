import { SetMetadata } from "@nestjs/common";

export const SKIP_TENANT_KEY = "sms:skipTenant";

/**
 * Marks a session-only route that must work without an active school
 * (own profile, logout, own sessions, active-school selection, password
 * change). `TenantGuard` (P5-02) skips the active-school/membership check
 * for these; every other non-public route requires an active school.
 */
export const SkipTenant = () => SetMetadata(SKIP_TENANT_KEY, true);
