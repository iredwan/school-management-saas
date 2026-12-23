import { SetMetadata } from "@nestjs/common";
import type { Permission } from "@sms/contracts";

export const PERMISSION_KEY = "sms:requirePermission";

/** Declares the permission key a protected route requires (TRD §3.3 #11). */
export const RequirePermission = (permission: Permission) =>
  SetMetadata(PERMISSION_KEY, permission);
