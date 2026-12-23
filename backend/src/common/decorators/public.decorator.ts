import { SetMetadata } from "@nestjs/common";

export const IS_PUBLIC_KEY = "sms:isPublic";

/**
 * Marks a route as publicly reachable (no session/tenant/permission required).
 * Every other route must pass Session → Tenant → Permission guards (S-02);
 * the global route-security test (P2-12) fails for any route that is neither
 * `@Public()` nor declares `@RequirePermission(...)`.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
