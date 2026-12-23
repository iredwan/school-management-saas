import {
  Inject,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { map, type Observable } from "rxjs";
import type { SuccessEnvelope } from "@sms/contracts";
import { RAW_RESPONSE_KEY } from "../decorators/raw-response.decorator.js";
import type { RequestWithId } from "./request-id.js";

/**
 * Wraps every successful handler result in the standard envelope
 * `{ data, meta: { requestId } }` (TRD §3.5). Handlers marked `@RawResponse()`
 * (health probes) pass through untouched. Errors are handled by
 * `AllExceptionsFilter`, never by this interceptor.
 */
@Injectable()
export class ResponseEnvelopeInterceptor implements NestInterceptor {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const raw = this.reflector.get<boolean | undefined>(
      RAW_RESPONSE_KEY,
      context.getHandler(),
    );
    if (raw === true) return next.handle();

    const request = context.switchToHttp().getRequest<RequestWithId>();
    const requestId = request.requestId ?? "";
    return next
      .handle()
      .pipe(
        map((data: unknown): SuccessEnvelope<unknown> | undefined =>
          data === undefined ? undefined : { data, meta: { requestId } },
        ),
      );
  }
}
