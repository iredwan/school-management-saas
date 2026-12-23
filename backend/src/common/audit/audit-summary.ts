/**
 * PII-free audit summary helpers (P2-09, TRD §3.5, S-12).
 *
 * `summary` stores field NAMES and IDs only — never values. That guarantees a
 * request body containing a password, OTP, token, email or any other personal
 * data can never leak through the `@Audit` interceptor.
 */
export interface AuditSummaryInput {
  readonly body?: unknown;
  readonly params?: Record<string, unknown> | undefined;
  readonly query?: Record<string, unknown> | undefined;
}

export interface AuditSummary {
  readonly fields: string[];
  readonly paramNames?: string[];
  readonly queryNames?: string[];
}

function objectKeys(value: unknown): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return [];
  }
  return Object.keys(value as Record<string, unknown>).sort();
}

/** Field names only — never any field values. */
export function buildAuditSummary(input: AuditSummaryInput): AuditSummary {
  const summary: {
    fields: string[];
    paramNames?: string[];
    queryNames?: string[];
  } = { fields: objectKeys(input.body) };

  const paramNames = objectKeys(input.params);
  if (paramNames.length > 0) summary.paramNames = paramNames;

  const queryNames = objectKeys(input.query);
  if (queryNames.length > 0) summary.queryNames = queryNames;

  return summary;
}

/**
 * Target id for an audited action: the returned resource's `id` when the
 * handler produced one, otherwise the `:id` route parameter.
 */
export function extractAuditTargetId(
  data: unknown,
  params: Record<string, unknown> | undefined,
): string | undefined {
  if (data !== null && typeof data === "object" && !Array.isArray(data)) {
    const id = (data as Record<string, unknown>).id;
    if (typeof id === "string" && id.length > 0 && id.length <= 64) return id;
    if (typeof id === "number" && Number.isFinite(id)) return String(id);
  }
  const paramId = params?.id;
  if (
    typeof paramId === "string" &&
    paramId.length > 0 &&
    paramId.length <= 64
  ) {
    return paramId;
  }
  return undefined;
}
