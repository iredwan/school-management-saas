import {
  Inject,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from "@nestjs/common";
import { HTTP_CODE_METADATA } from "@nestjs/common/constants";
import { Reflector } from "@nestjs/core";
import { from, lastValueFrom, type Observable } from "rxjs";
import { Prisma, type IdempotencyKey } from "../../generated/prisma/client.js";
import { RequestContextService } from "../context/request-context.service.js";
import { IDEMPOTENT_KEY } from "../decorators/idempotent.decorator.js";
import { AppError } from "../errors/app-error.js";
import {
  IdempotencyRepository,
  type IdempotencyScope,
  type StoredResponseBody,
} from "./idempotency.repository.js";
import {
  hashIdempotentRequest,
  IDEMPOTENCY_KEY_HEADER,
  isValidIdempotencyKey,
} from "./request-hash.js";

const KEY_TTL_MS = 24 * 60 * 60 * 1000; // TRD §3.5: 24 h
const POLL_INTERVAL_MS = 25;
const POLL_TIMEOUT_MS = 5_000;
const STALE_LOCK_MS = 60_000;

interface IdempotentHttpRequest {
  headers: Record<string, string | string[] | undefined>;
  method: string;
  path?: string;
  route?: { path?: string };
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
  body?: unknown;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toStoredJson(data: unknown): StoredResponseBody {
  if (data === undefined) return Prisma.JsonNull;
  try {
    return JSON.parse(JSON.stringify(data)) as Prisma.InputJsonValue;
  } catch {
    throw new AppError("INTERNAL_ERROR");
  }
}

function sameHash(stored: Uint8Array, candidate: Buffer): boolean {
  return Buffer.from(stored).equals(candidate);
}

const CONFLICT_PAYLOAD = new AppError(
  "CONFLICT",
  "Idempotency-Key was already used with a different request payload.",
);
const CONFLICT_IN_PROGRESS = new AppError(
  "CONFLICT",
  "A request with this Idempotency-Key is still in progress. Retry shortly.",
);

/**
 * Idempotency interceptor (P2-08, TRD §3.5, S-14). Applies only to handlers
 * declaring `@Idempotent()` (payment create, invoice generation, promotion
 * execute, export create — WF-02).
 *
 *  - Same key + same payload → replays the stored response without running
 *    the handler again.
 *  - Same key + different payload → 409 CONFLICT.
 *  - Concurrent duplicates → one request claims the row (unique constraint),
 *    the others poll and replay the completed result (handler runs once).
 *  - Handler failure releases the claim so the client may retry.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(IdempotencyRepository)
    private readonly repository: IdempotencyRepository,
    @Inject(RequestContextService)
    private readonly requestContext: RequestContextService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const required = this.reflector.getAllAndOverride<boolean | undefined>(
      IDEMPOTENT_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (required !== true) return next.handle();
    return from(this.execute(context, next));
  }

  private async execute(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<unknown> {
    const request = context.switchToHttp().getRequest<IdempotentHttpRequest>();

    const rawKey = request.headers[IDEMPOTENCY_KEY_HEADER];
    const key = Array.isArray(rawKey) ? rawKey[0] : rawKey;
    if (!isValidIdempotencyKey(key)) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Idempotency-Key header is required (8-128 chars).",
        { httpStatus: 400 },
      );
    }

    const schoolId = this.requestContext.schoolId;
    const userId = this.requestContext.userId;
    if (schoolId === undefined || userId === undefined) {
      throw new AppError("UNAUTHENTICATED");
    }
    const scope: IdempotencyScope = { schoolId, userId };

    const endpoint = `${request.method.toUpperCase()} ${context.getClass().name}.${context.getHandler().name}`;
    const requestHash = hashIdempotentRequest({
      method: request.method,
      route: request.route?.path ?? request.path ?? endpoint,
      params: request.params,
      query: request.query,
      body: request.body,
    });

    const existing = await this.repository.findByKey(scope, endpoint, key);
    if (existing) {
      return this.resolveExisting(existing, scope, endpoint, key, requestHash);
    }

    const claimed = await this.repository.claim(scope, {
      endpoint,
      key,
      requestHash,
      expiresAt: new Date(Date.now() + KEY_TTL_MS),
    });
    if (!claimed) {
      // Lost the race against a concurrent duplicate: wait and replay.
      return this.waitForCompletion(scope, endpoint, key, requestHash);
    }

    try {
      const data = await lastValueFrom(next.handle(), {
        defaultValue: undefined,
      });
      const statusCode =
        (Reflect.getMetadata(HTTP_CODE_METADATA, context.getHandler()) as
          number | undefined) ??
        (request.method.toUpperCase() === "POST" ? 201 : 200);
      await this.repository.complete(
        scope,
        claimed.id,
        statusCode,
        toStoredJson(data),
      );
      return data;
    } catch (error) {
      await this.repository.release(scope, claimed.id).catch(() => undefined);
      throw error;
    }
  }

  private async resolveExisting(
    row: IdempotencyKey,
    scope: IdempotencyScope,
    endpoint: string,
    key: string,
    requestHash: Buffer,
  ): Promise<unknown> {
    if (!sameHash(row.requestHash, requestHash)) {
      throw CONFLICT_PAYLOAD;
    }
    if (row.statusCode !== null) {
      return row.responseBody === null ? undefined : row.responseBody;
    }
    const lockedAt = row.lockedAt?.getTime() ?? 0;
    if (Date.now() - lockedAt > STALE_LOCK_MS) {
      // Crashed request left an unfinished claim: release it so a retry works.
      await this.repository.release(scope, row.id);
      throw CONFLICT_IN_PROGRESS;
    }
    return this.waitForCompletion(scope, endpoint, key, requestHash);
  }

  private async waitForCompletion(
    scope: IdempotencyScope,
    endpoint: string,
    key: string,
    requestHash: Buffer,
  ): Promise<unknown> {
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    for (;;) {
      const row = await this.repository.findByKey(scope, endpoint, key);
      if (row === null) throw CONFLICT_IN_PROGRESS;
      if (!sameHash(row.requestHash, requestHash)) throw CONFLICT_PAYLOAD;
      if (row.statusCode !== null) {
        return row.responseBody === null ? undefined : row.responseBody;
      }
      if (Date.now() >= deadline) throw CONFLICT_IN_PROGRESS;
      await sleep(POLL_INTERVAL_MS);
    }
  }
}
