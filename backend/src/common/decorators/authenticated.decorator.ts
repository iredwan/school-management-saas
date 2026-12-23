import { SetMetadata } from "@nestjs/common";

export const AUTHENTICATED_KEY = "sms:authenticated";

/**
 * Marks a route as "any signed-in user" (session required, no school
 * permission key). Non-public routes must carry either this or
 * `@RequirePermission(...)` — enforced by the P2-12 route-security test.
 */
export const Authenticated = () => SetMetadata(AUTHENTICATED_KEY, true);
