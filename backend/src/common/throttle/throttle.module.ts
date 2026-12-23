import { type ExecutionContext } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";
import { RATE_LIMITS, type RateLimitProfileName } from "./throttle.config.js";
import { rateLimitApplies } from "./throttler.guard.js";

/**
 * Throttler root configuration (P2-07): every TRD §3.6 named limit is
 * registered; `general` covers all routes and the others activate only on
 * routes that opt in with `@RateLimit("<name>")` (see `rateLimitApplies`).
 */
export const AppThrottlerModule = ThrottlerModule.forRoot({
  throttlers: (Object.keys(RATE_LIMITS) as RateLimitProfileName[]).map(
    (name) => ({
      name,
      limit: RATE_LIMITS[name].limit,
      ttl: RATE_LIMITS[name].ttl,
      skipIf: (context: ExecutionContext): boolean =>
        !rateLimitApplies(name, context),
    }),
  ),
});
