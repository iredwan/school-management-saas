import { Inject, Injectable } from "@nestjs/common";
import { Prisma, type IdempotencyKey } from "../../generated/prisma/client.js";
import { PrismaService } from "../../database/prisma.service.js";

export interface IdempotencyScope {
  readonly schoolId: string;
  readonly userId: string;
}

export interface IdempotencyClaimInput {
  readonly endpoint: string;
  readonly key: string;
  readonly requestHash: Buffer;
  readonly expiresAt: Date;
}

export type StoredResponseBody = Prisma.InputJsonValue | typeof Prisma.JsonNull;

/**
 * Repository for `idempotency_keys` (P2-08, 05_Schema §3.10). Every statement
 * runs through the tenant-scoped client (forced RLS, composite unique
 * `(school_id, user_id, endpoint, key)`).
 */
@Injectable()
export class IdempotencyRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  private tenant(scope: IdempotencyScope) {
    return this.db.forTenant({
      schoolId: scope.schoolId,
      userId: scope.userId,
    });
  }

  findByKey(
    scope: IdempotencyScope,
    endpoint: string,
    key: string,
  ): Promise<IdempotencyKey | null> {
    return this.tenant(scope).idempotencyKey.findUnique({
      where: {
        schoolId_userId_endpoint_key: {
          schoolId: scope.schoolId,
          userId: scope.userId,
          endpoint,
          key,
        },
      },
    });
  }

  /**
   * Inserts the in-flight claim row. Returns `null` when another request
   * already owns the key (unique violation P2002) so callers can race-safely
   * fall back to waiting/replaying.
   */
  async claim(
    scope: IdempotencyScope,
    input: IdempotencyClaimInput,
  ): Promise<IdempotencyKey | null> {
    try {
      return await this.tenant(scope).idempotencyKey.create({
        data: {
          schoolId: scope.schoolId,
          userId: scope.userId,
          endpoint: input.endpoint,
          key: input.key,
          requestHash: new Uint8Array(input.requestHash),
          lockedAt: new Date(),
          expiresAt: input.expiresAt,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return null;
      }
      throw error;
    }
  }

  async complete(
    scope: IdempotencyScope,
    id: string,
    statusCode: number,
    responseBody: StoredResponseBody,
  ): Promise<void> {
    await this.tenant(scope).idempotencyKey.update({
      where: { id },
      data: { statusCode, responseBody, lockedAt: null },
    });
  }

  async release(scope: IdempotencyScope, id: string): Promise<void> {
    await this.tenant(scope).idempotencyKey.deleteMany({ where: { id } });
  }
}
