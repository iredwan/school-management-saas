import { AppError } from "../../common/errors/app-error.js";
import type { CurrentTenantData } from "../../common/decorators/current-tenant.decorator.js";
import type { CurrentUserData } from "../../common/decorators/current-user.decorator.js";
import type { TenantCtx } from "../../database/tenant-context.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The school id always comes from the session-derived tenant context (S-03). */
export function requireSchoolId(schoolId: string | undefined): string {
  if (schoolId === undefined) throw new AppError("FORBIDDEN");
  return schoolId;
}

/** Malformed ids answer 404 exactly like foreign ids (no existence hint). */
export function requireUuid(id: string): string {
  if (!UUID_PATTERN.test(id)) throw new AppError("NOT_FOUND");
  return id;
}

/** Tenant context for repository calls (session-derived only). */
export function tenantCtxOf(
  tenant: CurrentTenantData,
  user: CurrentUserData,
): TenantCtx {
  return {
    ...(tenant.schoolId === undefined ? {} : { schoolId: tenant.schoolId }),
    ...(user.userId === undefined ? {} : { userId: user.userId }),
  };
}
