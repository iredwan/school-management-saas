import {
  ArgumentsHost,
  Catch,
  HttpException,
  Logger,
  type ExceptionFilter,
} from "@nestjs/common";
import type { ErrorCode, ErrorEnvelope } from "@sms/contracts";
import type { Response } from "express";
import type { RequestWithId } from "../http/request-id.js";
import {
  AppError,
  DEFAULT_ERROR_MESSAGES,
  statusToErrorCode,
} from "./app-error.js";

interface HttpLikeError {
  status?: unknown;
  statusCode?: unknown;
  type?: unknown;
}

function numericStatus(value: unknown): number | undefined {
  return typeof value === "number" && value >= 400 && value <= 599
    ? value
    : undefined;
}

/**
 * Global exception filter (P2-04, TRD §3.5, S-15): every failure leaves the
 * API as the standard error envelope
 * `{ error: { code, message, fieldErrors? }, meta: { requestId } }`.
 * Unexpected errors become a generic 500; the response never contains a stack
 * trace, SQL, file path or internal message.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithId>();
    const requestId = request.requestId ?? "";

    let httpStatus = 500;
    let code: ErrorCode = "INTERNAL_ERROR";
    let message: string =
      DEFAULT_ERROR_MESSAGES.INTERNAL_ERROR ?? "Something went wrong.";
    let fieldErrors: Record<string, string> | undefined;

    if (exception instanceof AppError) {
      httpStatus = exception.httpStatus;
      code = exception.code;
      message = exception.message;
      fieldErrors = exception.fieldErrors;
    } else if (exception instanceof HttpException) {
      httpStatus = exception.getStatus();
      code = statusToErrorCode(httpStatus);
      message = DEFAULT_ERROR_MESSAGES[code] ?? "Request failed.";
    } else {
      // Errors raised by express middleware (e.g. body-parser 413/400) carry
      // a numeric status but are not HttpException instances.
      const maybe = exception as HttpLikeError | null;
      const status = numericStatus(maybe?.status ?? maybe?.statusCode);
      if (status !== undefined) {
        httpStatus = status;
        code = statusToErrorCode(status);
        message = DEFAULT_ERROR_MESSAGES[code] ?? "Request failed.";
      } else {
        const detail =
          exception instanceof Error ? exception.message : String(exception);
        this.logger.error(
          `Unhandled error on ${request.method ?? ""} ${request.url ?? ""}: ${detail}`,
          exception instanceof Error ? exception.stack : undefined,
        );
      }
    }

    if (response.headersSent) {
      return;
    }

    const envelope: ErrorEnvelope = {
      error: {
        code,
        message,
        ...(fieldErrors !== undefined ? { fieldErrors } : {}),
      },
      meta: { requestId },
    };
    response.status(httpStatus).json(envelope);
  }
}
