import { SetMetadata } from "@nestjs/common";

export const ALLOW_UNVERIFIED_KEY = "sms:allowUnverified";

/**
 * Lets an authenticated-but-unverified user reach a handler. By default the
 * global VerifiedEmailGuard rejects such sessions with 403
 * EMAIL_NOT_VERIFIED. Only own-profile/verification/logout routes use this.
 */
export const AllowUnverified = () => SetMetadata(ALLOW_UNVERIFIED_KEY, true);
