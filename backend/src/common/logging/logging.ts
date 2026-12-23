import type { DestinationStream } from "pino";
import type { Options } from "pino-http";
import {
  REQUEST_ID_HEADER,
  resolveRequestId,
  type RequestWithId,
} from "../http/request-id.js";

/**
 * Pino redaction paths (TRD §3.5): cookies, authorization, passwords, OTPs
 * and tokens never reach the log stream. Request bodies are not logged by
 * pino-http by default; they are redacted too in case a serializer includes
 * them. Paths cover both top-level and one-level nested fields because callers
 * log plain objects like `{ password }` as well as `{ user: { password } }`.
 */
export const REDACT_PATHS: readonly string[] = [
  "req.headers.authorization",
  "req.headers.cookie",
  'res.headers["set-cookie"]',
  "req.body",
  "password",
  "*.password",
  "otp",
  "*.otp",
  "token",
  "*.token",
  "secret",
  "*.secret",
];

export const REDACT_CENSOR = "[REDACTED]";

export interface PinoHttpParams {
  readonly level: string;
  /** Test hook: capture log lines instead of writing to stdout. */
  readonly destination?: DestinationStream;
}

export function buildPinoHttpOptions(params: PinoHttpParams): Options {
  const options: Options = {
    level: params.level,
    redact: { paths: [...REDACT_PATHS], censor: REDACT_CENSOR },
    genReqId: (req, res) => {
      const request = req as unknown as RequestWithId;
      const existing = request.requestId;
      if (typeof existing === "string" && existing.length > 0) return existing;
      const id = resolveRequestId(request.headers?.[REQUEST_ID_HEADER]);
      request.requestId = id;
      res.setHeader("X-Request-Id", id);
      return id;
    },
    customProps: (req) => {
      const request = req as unknown as RequestWithId;
      return request.requestId === undefined
        ? {}
        : { requestId: request.requestId };
    },
    // Health probes would otherwise flood the log at the probe interval.
    autoLogging: {
      ignore: (req) => {
        const url = req.url ?? "";
        return (
          url.startsWith("/health/live") || url.startsWith("/health/ready")
        );
      },
    },
  };
  if (params.destination !== undefined) {
    options.stream = params.destination;
  }
  return options;
}
