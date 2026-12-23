import { SetMetadata } from "@nestjs/common";

export const IDEMPOTENT_KEY = "sms:idempotent";

/**
 * Opts a route into the Idempotency-Key interceptor (P2-08, TRD §3.5).
 * Required only on payment create, invoice generation, promotion execute and
 * export create (WF-02).
 */
export const Idempotent = () => SetMetadata(IDEMPOTENT_KEY, true);
