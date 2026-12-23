import { type ExecutionContext } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";

/** Trackers keyed by the request's account email when present, else IP. */
function accountTracker(req: Record<string, unknown>): string {
  const body = req.body as Record<string, unknown> | undefined;
  const email =
    typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email.length > 0) return "account:" + email;
  const ip = typeof req.ip === "string" ? req.ip : "unknown";
  return "ip:" + ip;
}

const ACCOUNT_TRACKED: ReadonlySet<string> = new Set([
  "loginAccount",
  "otpSend",
]);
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
      ...(ACCOUNT_TRACKED.has(name)
        ? { getTracker: (req: Record<string, unknown>) => accountTracker(req) }
        : {}),
    }),
  ),
});
