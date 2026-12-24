import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "../../database/prisma.service.js";
import type { TenantCtx } from "../../database/tenant-context.js";
import type { Prisma } from "../../generated/prisma/client.js";

export interface InvitationRow {
  readonly id: string;
  readonly email: string;
  readonly role: string;
  readonly expiresAt: Date;
  readonly acceptedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly createdAt: Date;
  readonly invitedBy: { readonly name: string } | null;
}

/**
 * Tenant-scoped repository for `user_invitations` (P5-04). Listing, creating,
 * resending and revoking all run inside the active school's RLS context; the
 * pre-context token lookup uses `app.find_invitation()` through
 * `tenant-raw.ts` instead (see InvitationsService).
 */
@Injectable()
export class InvitationsRepository {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  listPending(ctx: TenantCtx, schoolId: string): Promise<InvitationRow[]> {
    return this.db.forTenant(ctx).userInvitation.findMany({
      where: { schoolId, acceptedAt: null, revokedAt: null },
      include: { invitedBy: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    }) as Promise<InvitationRow[]>;
  }

  findById(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
  ): Promise<Prisma.UserInvitationGetPayload<object> | null> {
    return this.db
      .forTenant(ctx)
      .userInvitation.findFirst({ where: { id, schoolId } });
  }

  findPendingByEmail(
    ctx: TenantCtx,
    schoolId: string,
    email: string,
  ): Promise<Prisma.UserInvitationGetPayload<object> | null> {
    return this.db.forTenant(ctx).userInvitation.findFirst({
      where: { schoolId, email, acceptedAt: null, revokedAt: null },
    });
  }

  async findMemberByEmail(
    ctx: TenantCtx,
    schoolId: string,
    email: string,
  ): Promise<{ id: string; status: string } | null> {
    const row = await this.db.forTenant(ctx).schoolMembership.findFirst({
      where: { schoolId, user: { email } },
      select: { id: true, status: true },
    });
    return row;
  }

  create(
    ctx: TenantCtx,
    data: {
      readonly schoolId: string;
      readonly email: string;
      readonly role: "school_admin" | "teacher" | "accountant";
      readonly tokenHash: Uint8Array;
      readonly invitedById: string;
      readonly expiresAt: Date;
    },
  ) {
    return this.db.tenantTransaction(ctx, (tx) =>
      tx.userInvitation.create({
        data: { ...data, tokenHash: new Uint8Array(data.tokenHash) },
      }),
    );
  }

  async updateToken(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
    data: {
      readonly tokenHash: Uint8Array;
      readonly expiresAt: Date;
    },
  ): Promise<number> {
    const result = await this.db.forTenant(ctx).userInvitation.updateMany({
      where: { id, schoolId, acceptedAt: null, revokedAt: null },
      data: { ...data, tokenHash: new Uint8Array(data.tokenHash) },
    });
    return result.count;
  }

  async revoke(
    ctx: TenantCtx,
    schoolId: string,
    id: string,
    at: Date,
  ): Promise<number> {
    const result = await this.db.forTenant(ctx).userInvitation.updateMany({
      where: { id, schoolId, acceptedAt: null, revokedAt: null },
      data: { revokedAt: at },
    });
    return result.count;
  }

  findSchool(
    ctx: TenantCtx,
    schoolId: string,
  ): Promise<{ id: string; name: string; locale: string } | null> {
    return this.db.forTenant(ctx).school.findUnique({
      where: { id: schoolId },
      select: { id: true, name: true, locale: true },
    });
  }

  findUserName(userId: string): Promise<{ name: string } | null> {
    return this.db.user.findUnique({
      where: { id: userId },
      select: { name: true },
    });
  }
}
