import { StandardSchemaValidationPipe } from "@nestjs/common";
import { AppError } from "../errors/app-error.js";

/** Structural subset of a Standard Schema validation issue (path + message). */
export interface ValidationIssue {
  readonly message: string;
  readonly path?:
    ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
}

/**
 * Maps Nest Standard Schema validation issues to the flat `fieldErrors` map
 * of the error envelope (ADR-003, P2-04).
 *
 * ZOD 4 QUIRK (pinned by test): a strict object's unknown key is reported with
 * an EMPTY path and the key inside the message — `Unrecognized key: "extra"`.
 * The key is extracted from the message and used as the field name. Do not
 * change Zod's error messages/locale while this behavior is relied upon.
 */
export function issuesToFieldErrors(
  issues: readonly ValidationIssue[],
): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    const unrecognized = /^Unrecognized key: "(.+)"$/.exec(issue.message);
    let path: string;
    if (unrecognized?.[1] !== undefined) {
      path = unrecognized[1];
    } else {
      path = (issue.path ?? [])
        .map((segment) =>
          typeof segment === "object" && segment !== null && "key" in segment
            ? String(segment.key)
            : String(segment),
        )
        .join(".");
    }
    const key = path === "" ? "body" : path;
    const existing = fieldErrors[key];
    fieldErrors[key] =
      existing === undefined ? issue.message : `${existing}; ${issue.message}`;
  }
  return fieldErrors;
}

export function issuesToAppError(issues: readonly ValidationIssue[]): AppError {
  return new AppError("VALIDATION_ERROR", "Validation failed", {
    fieldErrors: issuesToFieldErrors(issues),
  });
}

/**
 * Production validation pipe: Nest's first-party Standard Schema pipe bound
 * globally; validation failures become 422 `VALIDATION_ERROR` with
 * `fieldErrors` (the envelope + requestId are added by AllExceptionsFilter).
 */
export function createValidationPipe(): StandardSchemaValidationPipe {
  return new StandardSchemaValidationPipe({
    exceptionFactory: (issues) => issuesToAppError(issues),
  });
}
