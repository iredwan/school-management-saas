import {
  StandardSchemaValidationPipe,
  UnprocessableEntityException,
} from "@nestjs/common";
import { ErrorEnvelope } from "@sms/contracts";
import { randomUUID } from "node:crypto";

export function buildSpikeValidationPipe(): StandardSchemaValidationPipe {
  return new StandardSchemaValidationPipe({
    exceptionFactory: (issues) => {
      const fieldErrors: Record<string, string> = {};
      for (const issue of issues) {
        // Zod 4 strictObject reports unknown keys with an EMPTY path; the key
        // lives in the message ("Unrecognized key: \"x\"").
        const unrecognized = /^Unrecognized key: "(.+)"$/.exec(issue.message);
        let path: string;
        if (unrecognized?.[1] !== undefined) {
          path = unrecognized[1];
        } else {
          path = (issue.path ?? [])
            .map((segment) =>
              typeof segment === "object" &&
              segment !== null &&
              "key" in segment
                ? String(segment.key)
                : String(segment),
            )
            .join(".");
        }
        const key = path === "" ? "body" : path;
        fieldErrors[key] =
          fieldErrors[key] === undefined
            ? issue.message
            : `${fieldErrors[key]}; ${issue.message}`;
      }
      const envelope: ErrorEnvelope = {
        error: {
          code: "VALIDATION_ERROR",
          message: "Validation failed",
          fieldErrors,
        },
        meta: { requestId: randomUUID() },
      };
      return new UnprocessableEntityException(envelope);
    },
  });
}
