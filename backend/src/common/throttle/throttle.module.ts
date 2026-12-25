import { type ExecutionContext } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";

function requestEmail(req: Record<string, unknown>): string {
  const body = req.body as Record<string, unknown> | undefined;
  return typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
}

function requestIp(req: Record<string, unknown>): string {
  return typeof req.ip === "string" ? req.ip : "unknown";
}

/** OTP send limits are per account email (TRD §3.6). */
function emailTracker(req: Record<string, unknown>): string {
  const email = requestEmail(req);
  if (email.length > 0) return "account:" + email;
  return "ip:" + requestIp(req);
}

/**
 * Login account limit is keyed by email + client IP so an attacker from one
 * address cannot lock a victim out of their account from another address.
 */
function loginAccountTracker(req: Record<string, unknown>): string {
  const email = requestEmail(req);
  if (email.length > 0) return `account:${email}:ip:${requestIp(req)}`;
  return "ip:" + requestIp(req);
}

const TRACKERS: Readonly<
  Record<string, (req: Record<string, unknown>) => string>
> = {
  loginAccount: loginAccountTracker,
  otpSend: emailTracker,
};
import { RATE_LIMITS, type RateLimitProfileName } from "./throttle.config.js";
import { rateLimitApplies } from "./throttler.guard.js";

/**
 * Throttler root configuration (P2-07): every TRD §3.6 named limit is
 * registered; `general` covers all routes and the others activate only on
 * routes that opt in with `@RateLimit("<name>")` (see `rateLimitApplies`).
 */
export const AppThrottlerModule = ThrottlerModule.forRoot({
  throttlers: (Object.keys(RATE_LIMITS) as RateLimitProfileName[]).map(
    (name) => {
      const tracker = TRACKERS[name];
      return {
        name,
        limit: RATE_LIMITS[name].limit,
        ttl: RATE_LIMITS[name].ttl,
        skipIf: (context: ExecutionContext): boolean =>
          !rateLimitApplies(name, context),
        ...(tracker === undefined
          ? {}
          : {
              getTracker: (req: Record<string, unknown>) => tracker(req),
            }),
      };
    },
  ),
});
