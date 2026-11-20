export type ErrorCode = string;

export interface ErrorEnvelope {
  error: {
    code: ErrorCode;
    message: string;
    fieldErrors?: Record<string, string>;
  };
  meta: {
    requestId: string;
  };
}
