import { SetMetadata } from "@nestjs/common";

export const RAW_RESPONSE_KEY = "sms:rawResponse";

/**
 * Marks a handler whose return value must NOT be wrapped in the standard
 * `{ data, meta }` envelope (infrastructure endpoints such as health probes).
 */
export const RawResponse = () => SetMetadata(RAW_RESPONSE_KEY, true);
