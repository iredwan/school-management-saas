import { SetMetadata } from "@nestjs/common";

export const PLATFORM_ADMIN_KEY = "sms:platformAdmin";

/**
 * Marks a route as Platform Super Admin only (P14-01, S-20). The route still
 * carries `@Authenticated()` (session required) and `@SkipTenant()` (no active
 * school); `PlatformAdminGuard` refuses every other session with 403.
 */
export const PlatformAdmin = () => SetMetadata(PLATFORM_ADMIN_KEY, true);
