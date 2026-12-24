import { Inject, Injectable } from "@nestjs/common";
import type { MembershipStatus, RoleKey } from "@sms/contracts";
import {
  escapeLike,
  paginationArgs,
  type NormalizedPageQuery,
} from "../../common/pagination/pagination.js";
import { PrismaService } from "../../database/prisma.service.js";
import { lockActiveAdmins } from "../../database/tenant-raw.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import type { Prisma } from "../../generated/prisma/client.js";

export interface UserListParams {
  readonly role?: RoleKey;
  readonly status?: MembershipStatus;
  readonly search?: string;
}

/**
 * Outcome of a guarded membership mutation: the row was updated, did not
 * exist in this school (`not_found`), or the change would leave the school
 * without an active School Admin (`last_admin`).
 */
export type GuardedMembershipOutcome =
  | { readonly kind: "updated" }
  | { readonly kind: "not_found" }
  | { readonly kind: "last_admin" };

export interface UserMembershipRow {
  readonly id: string;
  readonly userId: string;
  readonly role: string;
  readonly status: string;
  readonly createdAt: Date;
  readonly user: {
    readonly id: string;
    readonly name: string;
    readonly email: string;
    readonly emailVerifiedAt: Date | null;
    readonly lastLoginAt: Date | null;
  };
}

const USER_SELECT = {
  id: true,
  name: true,
  email: true,
  emailVerifiedAt: true,
  lastLoginAt: true,
} as const;

function orderByFor(
  sortBy: string | undefined,
  sortOrder: "asc" | "desc",
): Prisma.SchoolMembershipOrderByWithRelationInput[] {
  const direction = sortOrder;
  const tiebreak: Prisma.SchoolMembershipOrderByWithRelationInput = {
    id: sortOrder,
  };
  switch (sortBy) {
    case "email":
      return [{ user: { email: direction } }, tiebreak];
    case "role":
      return [{ role: direction }, tiebreak];
    case "status":
      return [{ status: direction }, tiebreak];
    case "lastLoginAt":
      return [{ user: { lastLoginAt: direction } }, tiebreak];
    case "createdAt":
      return [{ createdAt: direction }, tiebreak];
    case "name":
    default:
      return [{ user: { name: direction } }, tiebreak];
  }
}

/**
 * Repository for school memberships joined with the global user row
 * (P5-03). Always uses the tenant-scoped Prisma client with the school id
 * derived from the session; RLS is the authoritative boundary (S-03).
 */
@Injectable()
export class UsersRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  async listMembers(
    ctx: TenantCtx,
    schoolId: string,
    query: NormalizedPageQuery & UserListParams,
  ): Promise<{ rows: UserMembershipRow[]; total: number }> {
    const escaped =
      query.search === undefined ? undefined : escapeLike(query.search);
    const where: Prisma.SchoolMembershipWhereInput = {
      schoolId,
      ...(query.role === undefined ? {} : { role: query.role }),
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(escaped === undefined
        ? {}
        : {
            user: {
              OR: [
                { name: { contains: escaped, mode: "insensitive" } },
                { email: { contains: escaped, mode: "insensitive" } },
              ],
            },
          }),
    };
    const args = paginationArgs(query);
    const orderBy = orderByFor(query.sortBy, query.sortOrder);
    return this.db.tenantTransaction(ctx, async (tx) => {
      const [total, rows] = await Promise.all([
        tx.schoolMembership.count({ where }),
        tx.schoolMembership.findMany({
          where,
          include: { user: { select: USER_SELECT } },
          orderBy,
          skip: args.skip,
          take: args.take,
        }),
      ]);
      return { total, rows: rows as UserMembershipRow[] };
    });
  }

  findMembershipById(
    ctx: TenantCtx,
    schoolId: string,
    membershipId: string,
  ): Promise<UserMembershipRow | null> {
    return this.db.forTenant(ctx).schoolMembership.findFirst({
      where: { id: membershipId, schoolId },
      include: { user: { select: USER_SELECT } },
    }) as Promise<UserMembershipRow | null>;
  }

  /**
   * Changes the role of a membership inside the active school (P5-05).
   *
   * The last-admin guard runs in the same transaction under a row lock on
   * every active admin of the school (`lockActiveAdmins` → `SELECT … FOR
   * UPDATE`), so two admins demoting each other concurrently can never both
   * pass the check: the second transaction waits for the first to commit and
   * then sees that no other active admin remains (`last_admin`).
   */
  async updateRoleGuarded(
    ctx: TenantCtx,
    schoolId: string,
    membershipId: string,
    role: RoleKey,
  ): Promise<GuardedMembershipOutcome> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      await lockActiveAdmins(tx, schoolId);
      const target = await tx.schoolMembership.findFirst({
        where: { id: membershipId, schoolId },
        select: { id: true, role: true, status: true },
      });
      if (target === null) return { kind: "not_found" };
      if (target.role === role) return { kind: "updated" };
      if (
        target.role === "school_admin" &&
        target.status === "active" &&
        role !== "school_admin"
      ) {
        const others = await tx.schoolMembership.count({
          where: {
            schoolId,
            role: "school_admin",
            status: "active",
            id: { not: membershipId },
          },
        });
        if (others === 0) return { kind: "last_admin" };
      }
      const result = await tx.schoolMembership.updateMany({
        where: { id: membershipId, schoolId },
        data: { role },
      });
      return result.count === 1 ? { kind: "updated" } : { kind: "not_found" };
    });
  }

  /**
   * Suspends, reactivates or removes a membership (never hard-deleted) with
   * the same locked last-admin guard as `updateRoleGuarded`.
   */
  async updateStatusGuarded(
    ctx: TenantCtx,
    schoolId: string,
    membershipId: string,
    status: MembershipStatus,
  ): Promise<GuardedMembershipOutcome> {
    return this.db.tenantTransaction(ctx, async (tx) => {
      await lockActiveAdmins(tx, schoolId);
      const target = await tx.schoolMembership.findFirst({
        where: { id: membershipId, schoolId },
        select: { id: true, role: true, status: true },
      });
      if (target === null) return { kind: "not_found" };
      if (target.status === status) return { kind: "updated" };
      const leavesAdminPool =
        target.role === "school_admin" &&
        target.status === "active" &&
        status !== "active";
      if (leavesAdminPool) {
        const others = await tx.schoolMembership.count({
          where: {
            schoolId,
            role: "school_admin",
            status: "active",
            id: { not: membershipId },
          },
        });
        if (others === 0) return { kind: "last_admin" };
      }
      const result = await tx.schoolMembership.updateMany({
        where: { id: membershipId, schoolId },
        data: { status },
      });
      return result.count === 1 ? { kind: "updated" } : { kind: "not_found" };
    });
  }
}
