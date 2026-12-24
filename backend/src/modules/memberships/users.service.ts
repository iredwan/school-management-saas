import { Inject, Injectable } from "@nestjs/common";
import type {
  ChangeRoleInput,
  MembershipRole,
  Paginated,
  UserListItem,
  UserListQuery,
} from "@sms/contracts";
import { AuditService } from "../../common/audit/audit.service.js";
import { AppError } from "../../common/errors/app-error.js";
import {
  buildPageResult,
  type NormalizedPageQuery,
} from "../../common/pagination/pagination.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import { AuthRepository } from "../auth/auth.repository.js";
import { PasswordService } from "../auth/password/password.service.js";
import { SessionService } from "../auth/session/session.service.js";
import { UsersRepository, type UserMembershipRow } from "./users.repository.js";

/** Maps a membership+user row to the API contract (no extra columns leak). */
export function toUserListItem(row: UserMembershipRow): UserListItem {
  return {
    membershipId: row.id,
    userId: row.userId,
    name: row.user.name,
    email: row.user.email,
    emailVerified: row.user.emailVerifiedAt !== null,
    role: row.role as MembershipRole,
    status: row.status as UserListItem["status"],
    lastLoginAt: row.user.lastLoginAt
      ? row.user.lastLoginAt.toISOString()
      : null,
    joinedAt: row.createdAt.toISOString(),
  };
}

/**
 * Users & memberships service (P5-03 list; P5-05 role/suspend/reactivate/
 * remove). The school id always comes from the session-derived tenant context.
 * Business rules from Business Spec §11 ("User/role"): no self-change, the
 * last active School Admin is never demoted/suspended/removed, role changes
 * require re-authentication, and the target's sessions are revoked (TRD §3.6).
 */
@Injectable()
export class UsersService {
  constructor(
    @Inject(UsersRepository) private readonly repo: UsersRepository,
    @Inject(AuthRepository) private readonly authRepo: AuthRepository,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(
    ctx: TenantCtx,
    schoolId: string,
    query: UserListQuery,
  ): Promise<Paginated<UserListItem>> {
    const normalized: NormalizedPageQuery & {
      role?: UserListQuery["role"];
      status?: UserListQuery["status"];
    } = {
      page: query.page,
      pageSize: query.pageSize,
      sortOrder: query.sortOrder,
      ...(query.search === undefined ? {} : { search: query.search }),
      ...(query.sortBy === undefined ? {} : { sortBy: query.sortBy }),
      ...(query.role === undefined ? {} : { role: query.role }),
      ...(query.status === undefined ? {} : { status: query.status }),
    };
    const { rows, total } = await this.repo.listMembers(
      ctx,
      schoolId,
      normalized,
    );
    return buildPageResult(rows.map(toUserListItem), total, query);
  }

  private async loadMembership(
    ctx: TenantCtx,
    schoolId: string,
    membershipId: string,
  ): Promise<UserMembershipRow> {
    const row = await this.repo.findMembershipById(ctx, schoolId, membershipId);
    if (row === null) throw new AppError("NOT_FOUND");
    return row;
  }

  /**
   * Last-admin guard: refuses to demote/suspend/remove a membership when it
   * is the only active School Admin of the school (Business Spec §11).
   */
  private async assertNotLastAdmin(
    ctx: TenantCtx,
    schoolId: string,
    target: UserMembershipRow,
    message: string,
  ): Promise<void> {
    if (target.role !== "school_admin" || target.status !== "active") return;
    const others = await this.repo.countActiveAdmins(ctx, schoolId, target.id);
    if (others === 0) throw new AppError("CONFLICT", message);
  }

  /** Re-authentication for the role change (step-up, Business Spec §4.4). */
  private async assertReauthenticated(
    actorUserId: string,
    password: string,
  ): Promise<void> {
    const credential = await this.authRepo.findPasswordCredential(actorUserId);
    if (credential === null) {
      throw new AppError(
        "FORBIDDEN",
        "Re-authentication is not available for this account.",
      );
    }
    const ok = await this.passwords.verify(credential.passwordHash, password);
    if (!ok) {
      throw new AppError("VALIDATION_ERROR", "Current password is incorrect.", {
        fieldErrors: { currentPassword: "Current password is incorrect." },
      });
    }
  }

  /** `PATCH /users/:id/role` (P5-05): re-auth required, sessions revoked. */
  async changeRole(
    ctx: TenantCtx,
    schoolId: string,
    actorUserId: string,
    actorSessionId: string,
    membershipId: string,
    input: ChangeRoleInput,
  ): Promise<UserListItem> {
    const target = await this.loadMembership(ctx, schoolId, membershipId);
    if (target.userId === actorUserId) {
      throw new AppError("CONFLICT", "You cannot change your own role.");
    }
    await this.assertReauthenticated(actorUserId, input.currentPassword);
    if (target.role === input.role) return toUserListItem(target);
    await this.assertNotLastAdmin(
      ctx,
      schoolId,
      target,
      "The last School Admin cannot be demoted.",
    );
    const updated = await this.repo.updateRole(
      ctx,
      schoolId,
      membershipId,
      input.role,
    );
    if (updated !== 1) throw new AppError("NOT_FOUND");
    await this.sessions.markReauthenticated(actorSessionId);
    await this.sessions.revokeAllForUser(target.userId, "role_changed");
    await this.audit.record({
      action: "membership.role_changed",
      targetType: "membership",
      targetId: membershipId,
      summary: { from: target.role, to: input.role },
    });
    return toUserListItem({ ...target, role: input.role });
  }

  /** `POST /users/:id/suspend` (P5-05): sessions revoked, never last admin. */
  async suspend(
    ctx: TenantCtx,
    schoolId: string,
    actorUserId: string,
    membershipId: string,
  ): Promise<UserListItem> {
    const target = await this.loadMembership(ctx, schoolId, membershipId);
    if (target.userId === actorUserId) {
      throw new AppError("CONFLICT", "You cannot suspend your own access.");
    }
    await this.assertNotLastAdmin(
      ctx,
      schoolId,
      target,
      "The last School Admin cannot be suspended.",
    );
    if (target.status === "suspended") return toUserListItem(target);
    if (target.status === "removed") {
      throw new AppError("CONFLICT", "This membership was removed.");
    }
    const updated = await this.repo.updateStatus(
      ctx,
      schoolId,
      membershipId,
      "suspended",
    );
    if (updated !== 1) throw new AppError("NOT_FOUND");
    await this.sessions.revokeAllForUser(target.userId, "membership_suspended");
    await this.audit.record({
      action: "membership.suspended",
      targetType: "membership",
      targetId: membershipId,
      summary: { role: target.role },
    });
    return toUserListItem({ ...target, status: "suspended" });
  }

  /** `POST /users/:id/reactivate` (P5-05). */
  async reactivate(
    ctx: TenantCtx,
    schoolId: string,
    actorUserId: string,
    membershipId: string,
  ): Promise<UserListItem> {
    const target = await this.loadMembership(ctx, schoolId, membershipId);
    if (target.status === "active") return toUserListItem(target);
    const updated = await this.repo.updateStatus(
      ctx,
      schoolId,
      membershipId,
      "active",
    );
    if (updated !== 1) throw new AppError("NOT_FOUND");
    await this.audit.record({
      action: "membership.reactivated",
      targetType: "membership",
      targetId: membershipId,
      summary: { role: target.role },
    });
    void actorUserId;
    return toUserListItem({ ...target, status: "active" });
  }

  /**
   * `DELETE /users/:id` (P5-05): removes the membership (status `removed`;
   * the row is never hard-deleted so history/audit stay intact).
   */
  async remove(
    ctx: TenantCtx,
    schoolId: string,
    actorUserId: string,
    membershipId: string,
  ): Promise<UserListItem> {
    const target = await this.loadMembership(ctx, schoolId, membershipId);
    if (target.userId === actorUserId) {
      throw new AppError("CONFLICT", "You cannot remove your own access.");
    }
    await this.assertNotLastAdmin(
      ctx,
      schoolId,
      target,
      "The last School Admin cannot be removed.",
    );
    if (target.status === "removed") return toUserListItem(target);
    const updated = await this.repo.updateStatus(
      ctx,
      schoolId,
      membershipId,
      "removed",
    );
    if (updated !== 1) throw new AppError("NOT_FOUND");
    await this.sessions.revokeAllForUser(target.userId, "membership_removed");
    await this.audit.record({
      action: "membership.removed",
      targetType: "membership",
      targetId: membershipId,
      summary: { role: target.role },
    });
    return toUserListItem({ ...target, status: "removed" });
  }
}
