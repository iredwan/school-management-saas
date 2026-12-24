import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import {
  AcceptInvitationSchema,
  CreateInvitationSchema,
  InvitationPreviewQuerySchema,
  type AcceptInvitationInput,
  type AuthMe,
  type CreateInvitationInput,
  type InvitationCreated,
  type InvitationList,
  type InvitationPreview,
} from "@sms/contracts";
import { Authenticated } from "../../common/decorators/authenticated.decorator.js";
import {
  CurrentTenant,
  type CurrentTenantData,
} from "../../common/decorators/current-tenant.decorator.js";
import {
  CurrentUser,
  type CurrentUserData,
} from "../../common/decorators/current-user.decorator.js";
import { Public } from "../../common/decorators/public.decorator.js";
import { RequirePermission } from "../../common/decorators/require-permission.decorator.js";
import { SkipTenant } from "../../common/decorators/skip-tenant.decorator.js";
import { AppError } from "../../common/errors/app-error.js";
import { isUuid } from "../../common/util/uuid.js";
import { AuthService } from "../auth/auth.service.js";
import type { AuthenticatedRequest } from "../auth/auth.types.js";
import { InvitationsService } from "./invitations.service.js";

function requireSchool(tenant: CurrentTenantData): string {
  if (tenant.schoolId === undefined) throw new AppError("FORBIDDEN");
  return tenant.schoolId;
}

function requireUuid(id: string): string {
  if (!isUuid(id)) throw new AppError("NOT_FOUND");
  return id;
}

/**
 * Invitation endpoints (P5-04): list/create/resend/revoke for school admins
 * (`users.read`/`users.manage`), public preview by token, and accept for the
 * signed-in invitee.
 */
@Controller("invitations")
export class InvitationsController {
  constructor(
    @Inject(InvitationsService)
    private readonly invitations: InvitationsService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  @RequirePermission("users.read")
  @Get()
  list(@CurrentTenant() tenant: CurrentTenantData): Promise<InvitationList> {
    return this.invitations.list(
      { schoolId: tenant.schoolId },
      requireSchool(tenant),
    );
  }

  @RequirePermission("users.manage")
  @Post()
  @HttpCode(201)
  create(
    @Body({ schema: CreateInvitationSchema }) body: CreateInvitationInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<InvitationCreated> {
    if (user.userId === undefined) throw new AppError("UNAUTHENTICATED");
    return this.invitations.create(
      { schoolId: tenant.schoolId },
      requireSchool(tenant),
      user.userId,
      body,
    );
  }

  @RequirePermission("users.manage")
  @Post(":id/resend")
  @HttpCode(200)
  resend(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
  ): Promise<InvitationCreated> {
    return this.invitations.resend(
      { schoolId: tenant.schoolId },
      requireSchool(tenant),
      requireUuid(id),
    );
  }

  @RequirePermission("users.manage")
  @Delete(":id")
  async revoke(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
  ): Promise<{ status: "revoked" }> {
    await this.invitations.revoke(
      { schoolId: tenant.schoolId },
      requireSchool(tenant),
      requireUuid(id),
    );
    return { status: "revoked" };
  }

  /** Public preview of a pending invitation (token is the secret). */
  @Public()
  @Get("preview")
  preview(
    @Query({ schema: InvitationPreviewQuerySchema })
    query: {
      token: string;
    },
  ): Promise<InvitationPreview> {
    return this.invitations.preview(query.token);
  }

  /**
   * Accepts an invitation for the signed-in verified user; when the session
   * has no active school yet, the newly joined school becomes active.
   */
  @Authenticated()
  @SkipTenant()
  @Post("accept")
  @HttpCode(200)
  async accept(
    @Body({ schema: AcceptInvitationSchema }) body: AcceptInvitationInput,
    @Req() req: Request,
  ): Promise<AuthMe> {
    const auth = (req as unknown as AuthenticatedRequest).auth;
    if (auth === undefined) throw new AppError("UNAUTHENTICATED");
    const joined = await this.invitations.accept(
      auth.user.id,
      auth.user.email,
      body,
    );
    if (auth.session.activeSchoolId === null) {
      return this.auth.setActiveSchool(
        auth.user.id,
        auth.session.id,
        joined.schoolId,
      );
    }
    return this.auth.buildAuthMe(auth.user.id, auth.session.activeSchoolId);
  }
}
