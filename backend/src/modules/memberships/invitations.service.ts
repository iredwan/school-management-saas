import { Inject, Injectable } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import {
  INVITATION_TTL_HOURS,
  type AcceptInvitationInput,
  type CreateInvitationInput,
  type InvitationCreated,
  type InvitationList,
  type InvitationPreview,
  type MembershipRole,
} from "@sms/contracts";
import { AuditService } from "../../common/audit/audit.service.js";
import { AppError } from "../../common/errors/app-error.js";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import { findInvitationByTokenHash } from "../../database/tenant-raw.js";
import { MailService } from "../mail/mail.service.js";
import type { MailLocale } from "../mail/mail.templates.js";
import { InvitationsRepository } from "./invitations.repository.js";

export function hashInvitationToken(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

function newInvitationToken(): string {
  return randomBytes(32).toString("base64url");
}

function toMailLocale(locale: string): MailLocale {
  return locale === "en" ? "en" : "bn";
}

const ROLE_LABELS: Record<MembershipRole, { bn: string; en: string }> = {
  school_admin: { bn: "স্কুল অ্যাডমিন", en: "School Admin" },
  teacher: { bn: "শিক্ষক", en: "Teacher" },
  accountant: { bn: "হিসাবরক্ষক", en: "Accountant" },
};

const invalidToken = (): AppError =>
  new AppError(
    "VALIDATION_ERROR",
    "This invitation link is invalid or has expired.",
    {
      httpStatus: 400,
      fieldErrors: { token: "This invitation link is invalid or has expired." },
    },
  );

/**
 * Invitation flow (P5-04, US-005, Business Spec §4.1.1): hashed single-use
 * token with a 72 h expiry, one pending invitation per school+email, email
 * delivery after the commit, token acceptance before any tenant context via
 * `app.find_invitation()`. The last-admin and self-escalation rules are
 * enforced on the membership itself (P5-05) and by never letting a client
 * pick its own role: the role always comes from the invitation row.
 */
@Injectable()
export class InvitationsService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(InvitationsRepository) private readonly repo: InvitationsRepository,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(ctx: TenantCtx, schoolId: string): Promise<InvitationList> {
    const rows = await this.repo.listPending(ctx, schoolId);
    return {
      items: rows.map((row) => ({
        id: row.id,
        email: row.email,
        role: row.role as MembershipRole,
        expiresAt: row.expiresAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        invitedByName: row.invitedBy?.name ?? null,
      })),
    };
  }

  async create(
    ctx: TenantCtx,
    schoolId: string,
    actorUserId: string,
    input: CreateInvitationInput,
  ): Promise<InvitationCreated> {
    const member = await this.repo.findMemberByEmail(
      ctx,
      schoolId,
      input.email,
    );
    if (member !== null) {
      throw new AppError(
        "CONFLICT",
        member.status === "active"
          ? "This email already belongs to a member of this school."
          : "This email already has a membership in this school. Reactivate it instead.",
      );
    }
    const pending = await this.repo.findPendingByEmail(
      ctx,
      schoolId,
      input.email,
    );
    if (pending !== null) {
      throw new AppError(
        "CONFLICT",
        "An invitation for this email is already pending. Resend or revoke it instead.",
      );
    }

    const token = newInvitationToken();
    const expiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 60 * 60_000);
    const created = await this.repo.create(ctx, {
      schoolId,
      email: input.email,
      role: input.role,
      tokenHash: hashInvitationToken(token),
      invitedById: actorUserId,
      expiresAt,
    });

    await this.sendInvitationEmail(ctx, schoolId, actorUserId, {
      email: input.email,
      role: input.role,
      token,
    });
    await this.audit.record({
      action: "invitation.created",
      targetType: "invitation",
      targetId: created.id,
      summary: { email: input.email, role: input.role },
    });
    return {
      id: created.id,
      email: created.email,
      role: created.role as MembershipRole,
      expiresAt: created.expiresAt.toISOString(),
    };
  }

  private async sendInvitationEmail(
    ctx: TenantCtx,
    schoolId: string,
    actorUserId: string,
    params: {
      readonly email: string;
      readonly role: MembershipRole;
      readonly token: string;
    },
  ): Promise<void> {
    const [school, inviter] = await Promise.all([
      this.repo.findSchool(ctx, schoolId),
      this.repo.findUserName(actorUserId),
    ]);
    const locale = toMailLocale(school?.locale ?? "bn");
    const acceptUrl = `${this.config.FRONTEND_URL.replace(/\/+$/, "")}/accept-invite?token=${encodeURIComponent(params.token)}`;
    await this.mail.sendInvitation(params.email, locale, {
      schoolName: school?.name ?? "",
      roleLabel: ROLE_LABELS[params.role][locale],
      acceptUrl,
      ...(inviter === null ? {} : { inviterName: inviter.name }),
    });
  }

  async resend(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
  ): Promise<InvitationCreated> {
    const row = await this.repo.findById(ctx, schoolId, id);
    if (row === null) throw new AppError("NOT_FOUND");
    if (row.acceptedAt !== null) {
      throw new AppError("CONFLICT", "This invitation was already accepted.");
    }
    if (row.revokedAt !== null) {
      throw new AppError("CONFLICT", "This invitation was revoked.");
    }
    const token = newInvitationToken();
    const expiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 60 * 60_000);
    const updated = await this.repo.updateToken(ctx, schoolId, id, {
      tokenHash: hashInvitationToken(token),
      expiresAt,
    });
    if (updated !== 1) {
      throw new AppError("CONFLICT", "This invitation is no longer pending.");
    }
    await this.sendInvitationEmail(ctx, schoolId, row.invitedById, {
      email: row.email,
      role: row.role as MembershipRole,
      token,
    });
    await this.audit.record({
      action: "invitation.resent",
      targetType: "invitation",
      targetId: id,
      summary: { email: row.email, role: row.role },
    });
    return {
      id,
      email: row.email,
      role: row.role as MembershipRole,
      expiresAt: expiresAt.toISOString(),
    };
  }

  async revoke(ctx: TenantCtx, schoolId: string, id: string): Promise<void> {
    const row = await this.repo.findById(ctx, schoolId, id);
    if (row === null) throw new AppError("NOT_FOUND");
    if (row.acceptedAt !== null) {
      throw new AppError("CONFLICT", "This invitation was already accepted.");
    }
    if (row.revokedAt !== null) return;
    const count = await this.repo.revoke(ctx, schoolId, id, new Date());
    if (count !== 1) {
      throw new AppError("CONFLICT", "This invitation is no longer pending.");
    }
    await this.audit.record({
      action: "invitation.revoked",
      targetType: "invitation",
      targetId: id,
      summary: { email: row.email, role: row.role },
    });
  }

  private async lookup(token: string) {
    if (token.length < 16 || token.length > 200) throw invalidToken();
    const found = await findInvitationByTokenHash(
      this.db,
      new Uint8Array(hashInvitationToken(token)),
    );
    if (found === null) throw invalidToken();
    if (found.expires_at.getTime() <= Date.now()) throw invalidToken();
    return found;
  }

  async preview(token: string): Promise<InvitationPreview> {
    const found = await this.lookup(token);
    return {
      schoolName: found.school_name,
      email: found.email,
      role: found.role as MembershipRole,
      expiresAt: found.expires_at.toISOString(),
    };
  }

  /**
   * Accepts an invitation for the signed-in user. The email must match the
   * invitation (mismatch = 403, never reveals other invitations); the
   * membership row is created or reactivated inside one tenant transaction
   * and the invitation is marked accepted atomically (single-use even under
   * races).
   */
  async accept(
    userId: string,
    userEmail: string,
    input: AcceptInvitationInput,
  ): Promise<{ readonly schoolId: string; readonly role: MembershipRole }> {
    const found = await this.lookup(input.token);
    if (found.email.toLowerCase() !== userEmail.toLowerCase()) {
      throw new AppError("FORBIDDEN", "This invitation is for another email.");
    }
    const schoolId = found.school_id;
    const role = found.role as MembershipRole;
    await this.db.tenantTransaction({ userId, schoolId }, async (tx) => {
      const consumed = await tx.userInvitation.updateMany({
        where: { id: found.id, acceptedAt: null, revokedAt: null },
        data: { acceptedAt: new Date() },
      });
      if (consumed.count !== 1) {
        throw new AppError(
          "CONFLICT",
          "This invitation was already used or revoked.",
        );
      }
      const existing = await tx.schoolMembership.findUnique({
        where: { schoolId_userId: { schoolId, userId } },
      });
      if (existing === null) {
        await tx.schoolMembership.create({
          data: {
            schoolId,
            userId,
            role,
            status: "active",
            invitedById: found.invited_by,
          },
        });
      } else if (existing.status !== "active") {
        await tx.schoolMembership.update({
          where: { schoolId_userId: { schoolId, userId } },
          data: { role, status: "active", invitedById: found.invited_by },
        });
      } else {
        throw new AppError(
          "CONFLICT",
          "You are already a member of this school.",
        );
      }
    });
    await this.audit.record({
      action: "invitation.accepted",
      schoolId,
      actorUserId: userId,
      actorRole: role,
      targetType: "invitation",
      targetId: found.id,
      summary: { role },
    });
    return { schoolId, role };
  }
}
