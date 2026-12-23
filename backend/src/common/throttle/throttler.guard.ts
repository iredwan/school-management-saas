import { Inject, Injectable, type ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import {
  ThrottlerGuard,
  getOptionsToken,
  getStorageToken,
  type ThrottlerLimitDetail,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from "@nestjs/throttler";
import {
  RATE_LIMIT_PROFILES_KEY,
  RATE_LIMIT_SKIP_KEY,
  type RateLimitProfileName,
} from "./throttle.config.js";

/**
 * Decides whether a named throttler applies to a route: `general` applies to
 * everything except `@SkipRateLimit()` routes; every other profile applies
 * only when the route/controller opts in with `@RateLimit(name)`.
 */
export function rateLimitApplies(
  name: RateLimitProfileName,
  context: ExecutionContext,
): boolean {
  const targets = [context.getHandler(), context.getClass()];
  for (const target of targets) {
    if (Reflect.getMetadata(RATE_LIMIT_SKIP_KEY, target) === true) {
      return false;
    }
  }
  if (name === "general") return true;
  for (const target of targets) {
    const profiles = Reflect.getMetadata(RATE_LIMIT_PROFILES_KEY, target) as
      readonly string[] | undefined;
    if (profiles?.includes(name) === true) return true;
  }
  return false;
}

/**
 * Application throttler guard: the @nestjs/throttler guard plus a numeric
 * `Retry-After` header (seconds) on every 429 (S-06, P2-07). The default
 * exception filter maps the thrown 429 to the `RATE_LIMITED` envelope.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  constructor(
    @Inject(getOptionsToken()) options: ThrottlerModuleOptions,
    @Inject(getStorageToken()) storage: ThrottlerStorage,
    @Inject(Reflector) reflector: Reflector,
  ) {
    super(options, storage, reflector);
  }

  protected override async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    const response = context.switchToHttp().getResponse<{
      setHeader(name: string, value: string): void;
    }>();
    if (typeof response.setHeader === "function") {
      const seconds = Math.max(1, Math.ceil(detail.timeToBlockExpire));
      response.setHeader("Retry-After", String(seconds));
    }
    await super.throwThrottlingException(context, detail);
  }
}
