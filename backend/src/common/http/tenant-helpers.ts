import type { CurrentTenantData } from "../decorators/current-tenant.decorator.js";
import type { CurrentUserData } from "../decorators/current-user.decorator.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import { AppError } from "../errors/app-error.js";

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

export function requireUserId(user: CurrentUserData): string {
  if (user.userId === undefined) throw new AppError("UNAUTHENTICATED");
  return user.userId;
}

export function conflict(message: string): AppError {
  return new AppError("CONFLICT", message);
}

export function validation(fieldErrors: Record<string, string>): AppError {
  return new AppError("VALIDATION_ERROR", undefined, { fieldErrors });
}

/** `YYYY-MM-DD` from a Prisma `@db.Date` value (stored as UTC midnight). */
export function dateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** Parses a `YYYY-MM-DD` business date into the UTC-midnight Date Prisma uses. */
export function toDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}
