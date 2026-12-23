import { z } from "zod";

/**
 * Stable error codes clients may depend on (Business Spec §8.3, P2-04).
 * Every error response carries one of these in `error.code`.
 */
export const ERROR_CODES = [
  "VALIDATION_ERROR",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "EMAIL_NOT_VERIFIED",
  "OTP_INVALID",
  "OTP_EXPIRED",
  "RATE_LIMITED",
  "PAYLOAD_TOO_LARGE",
  "UNSUPPORTED_MEDIA_TYPE",
  "INTERNAL_ERROR",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const ErrorCodeSchema = z.enum(ERROR_CODES);

export const FieldErrorsSchema = z.record(z.string(), z.string());
export type FieldErrors = z.infer<typeof FieldErrorsSchema>;

export const ErrorEnvelopeSchema = z.strictObject({
  error: z.strictObject({
    code: ErrorCodeSchema,
    message: z.string(),
    fieldErrors: FieldErrorsSchema.optional(),
  }),
  meta: z.strictObject({
    requestId: z.string(),
  }),
});

export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;

export const SuccessMetaSchema = z.strictObject({
  requestId: z.string(),
});
export type SuccessMeta = z.infer<typeof SuccessMetaSchema>;

/** `{ data, meta: { requestId } }` success envelope (TRD §3.5). */
export function successEnvelopeSchema<T extends z.ZodType>(data: T) {
  return z.strictObject({ data, meta: SuccessMetaSchema });
}

export interface SuccessEnvelope<T> {
  data: T;
  meta: { requestId: string };
}
