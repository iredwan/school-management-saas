import { SetMetadata } from "@nestjs/common";

/**
 * Named rate-limit profiles (TRD §3.6, P2-07). TTLs are milliseconds for
 * @nestjs/throttler; `limit` is requests per window. Trackers default to the
 * client IP; P3-13 adds per-account keys for auth routes.
 */
export const RATE_LIMITS = {
  /** General API: 300 requests / minute. */
  general: { limit: 300, ttl: 60_000 },
  /** Login: 10 attempts / 15 minutes (per IP). */
  login: { limit: 10, ttl: 15 * 60_000 },
  /** Login: 10 attempts / 15 minutes (per account email). */
  loginAccount: { limit: 10, ttl: 15 * 60_000 },
  /** Register: 5 / hour. */
  register: { limit: 5, ttl: 60 * 60_000 },
  /** OTP send: 3 / 10 minutes / account. */
  otpSend: { limit: 3, ttl: 10 * 60_000 },
  /** OTP verify: 10 / 10 minutes. */
  otpVerify: { limit: 10, ttl: 10 * 60_000 },
  /** Forgot password: 3 / hour. */
  forgotPassword: { limit: 3, ttl: 60 * 60_000 },
  /** Upload: 30 / 10 minutes / user. */
  upload: { limit: 30, ttl: 10 * 60_000 },
} as const satisfies Record<
  string,
  { readonly limit: number; readonly ttl: number }
>;

export type RateLimitProfileName = keyof typeof RATE_LIMITS;

export const RATE_LIMIT_PROFILES_KEY = "sms:rateLimitProfiles";
export const RATE_LIMIT_SKIP_KEY = "sms:rateLimitSkip";

/**
 * Opts a route/controller into a named throttle profile in addition to the
 * general limit, e.g. `@RateLimit("login")` on the login endpoint.
 */
export const RateLimit = (...profiles: RateLimitProfileName[]) =>
  SetMetadata(RATE_LIMIT_PROFILES_KEY, profiles);

/** Exempts infrastructure routes (health probes) from every throttle. */
export const SkipRateLimit = () => SetMetadata(RATE_LIMIT_SKIP_KEY, true);
