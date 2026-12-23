import {
  Inject,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { mergeMap, type Observable } from "rxjs";
import {
  AUDIT_KEY,
  type AuditMetadata,
} from "../decorators/audit.decorator.js";
import { AuditService } from "./audit.service.js";
import { buildAuditSummary, extractAuditTargetId } from "./audit-summary.js";

interface AuditableHttpRequest {
  body?: unknown;
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
}

/**
 * `@Audit` interceptor (P2-09): after a decorated handler succeeds, records
 * the audit event with the request context (school, actor, role, request id,
 * IP). Summary contains field names and the target id only — never values.
 * Failed handlers record nothing through this path (explicit
 * `AuditService.record()` calls cover failures).
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const metadata = this.reflector.getAllAndOverride<
      AuditMetadata | undefined
    >(AUDIT_KEY, [context.getHandler(), context.getClass()]);
    if (metadata === undefined) return next.handle();

    const request = context.switchToHttp().getRequest<AuditableHttpRequest>();

    return next.handle().pipe(
      mergeMap(async (data: unknown) => {
        const targetId = extractAuditTargetId(data, request.params);
        await this.audit.record({
          action: metadata.action,
          ...(metadata.targetType === undefined
            ? {}
            : { targetType: metadata.targetType }),
          ...(targetId === undefined ? {} : { targetId }),
          summary: {
            ...buildAuditSummary({
              body: request.body,
              params: request.params,
              query: request.query,
            }),
          },
        });
        return data;
      }),
    );
  }
}
