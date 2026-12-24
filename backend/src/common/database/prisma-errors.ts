import { Prisma } from "../../generated/prisma/client.js";

/**
 * Narrow helpers around the Prisma error shapes the people/admission modules
 * have to translate (same approach as P7-02). Prisma 7 with the pg driver
 * adapter keeps the PostgreSQL error inside `meta.driverAdapterError.cause`
 * (originalCode + constraint), so unique/FK/check violations map to stable
 * API errors.
 */

export interface DriverAdapterCause {
  readonly originalCode?: string;
  readonly originalMessage?: string;
  readonly constraint?: {
    readonly index?: string;
    readonly foreignKey?: unknown;
  };
}

export function prismaErrorCode(error: unknown): string | null {
  return error instanceof Prisma.PrismaClientKnownRequestError
    ? error.code
    : null;
}

export function driverCause(error: unknown): DriverAdapterCause | null {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return null;
  const meta = error.meta as
    { driverAdapterError?: { cause?: DriverAdapterCause } } | undefined;
  return meta?.driverAdapterError?.cause ?? null;
}

/** Name of the unique index that was violated (`P2002`), when known. */
export function uniqueIndex(error: unknown): string | null {
  if (prismaErrorCode(error) !== "P2002") return null;
  return driverCause(error)?.constraint?.index ?? "";
}

/** Foreign-key violation (`P2003` / PostgreSQL `23503`). */
export function isForeignKeyViolation(error: unknown): boolean {
  if (prismaErrorCode(error) === "P2003") return true;
  return driverCause(error)?.originalCode === "23503";
}

/** CHECK-constraint violation (PostgreSQL `23514`). */
export function isCheckViolation(error: unknown): boolean {
  return driverCause(error)?.originalCode === "23514";
}

/** Exclusion-constraint violation (`23P01`, e.g. overlapping academic years). */
export function isExclusionViolation(error: unknown): boolean {
  return driverCause(error)?.originalCode === "23P01";
}

/** Row to update/delete was not found inside the tenant (RLS filtered it). */
export function isNotFoundError(error: unknown): boolean {
  return prismaErrorCode(error) === "P2025";
}
