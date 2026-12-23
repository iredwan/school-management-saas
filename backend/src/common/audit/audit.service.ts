import { Inject, Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../../database/prisma.service.js";
import { RequestContextService } from "../context/request-context.service.js";

/** Platform event school id (nullable on `audit_logs`). */
export interface AuditRecordInput {
  /** Dotted lower-case action, e.g. `payment.verify` (DB CHECK enforced). */
  readonly action: string;
  readonly targetType?: string;
  readonly targetId?: string;
  /** Field names / IDs only — never secrets or raw PII. */
  readonly summary?: Readonly<Record<string, unknown>>;
  /** Explicit overrides for platform/auth-failure events (server-side only). */
  readonly schoolId?: string | null;
  readonly actorUserId?: string | null;
  readonly actorRole?: string | null;
  readonly ip?: string | null;
  readonly requestId?: string | null;
}

/**
 * Audit writer (P2-09, TRD §3.5). Context (school, actor, role, request id,
 * IP) is taken from the request CLS store; explicit overrides exist only for
 * server-side platform/auth-failure events. Rows are append-only — UPDATE,
 * DELETE and TRUNCATE are denied by trigger and privileges.
 */
@Injectable()
export class AuditService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(RequestContextService)
    private readonly requestContext: RequestContextService,
  ) {}

  async record(input: AuditRecordInput): Promise<void> {
    const snapshot = this.requestContext.snapshot();
    const schoolId =
      input.schoolId !== undefined
        ? input.schoolId
        : (snapshot.schoolId ?? null);
    const actorUserId =
      input.actorUserId !== undefined
        ? input.actorUserId
        : (snapshot.userId ?? null);
    const actorRole =
      input.actorRole !== undefined ? input.actorRole : (snapshot.role ?? null);
    const requestId =
      input.requestId !== undefined
        ? input.requestId
        : snapshot.requestId === ""
          ? null
          : snapshot.requestId;
    const ip =
      input.ip !== undefined ? input.ip : (this.requestContext.ip ?? null);

    // createMany (no INSERT ... RETURNING): platform rows (school_id NULL)
    // are accepted by the INSERT policy in any context, but they are only
    // SELECT-visible in platform support mode — RETURNING would fail RLS.
    await this.db
      .forTenant({
        schoolId: schoolId ?? undefined,
        userId: actorUserId ?? undefined,
      })
      .auditLog.createMany({
        data: {
          schoolId,
          actorUserId,
          actorRole,
          action: input.action,
          targetType: input.targetType ?? null,
          targetId: input.targetId ?? null,
          summary: JSON.parse(
            JSON.stringify(input.summary ?? {}),
          ) as Prisma.InputJsonObject,
          ip,
          requestId,
        },
      });
  }
}
