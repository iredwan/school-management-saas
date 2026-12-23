import { SetMetadata } from "@nestjs/common";

export const AUDIT_KEY = "sms:audit";

export interface AuditMetadata {
  /** Dotted lower-case action, e.g. `student.create` (DB CHECK enforced). */
  readonly action: string;
  readonly targetType?: string;
}

/**
 * Records an audit event after the handler succeeds (P2-09, TRD §3.5).
 * The interceptor stores field NAMES and IDs only — never values.
 */
export const Audit = (metadata: AuditMetadata) =>
  SetMetadata(AUDIT_KEY, metadata);
