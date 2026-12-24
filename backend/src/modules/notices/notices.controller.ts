import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import {
  AttachNoticeFileSchema,
  CreateNoticeSchema,
  NoticeFeedQuerySchema,
  NoticeListQuerySchema,
  PublishNoticeSchema,
  UpdateNoticeSchema,
  type AttachNoticeFileInput,
  type CreateNoticeInput,
  type Notice,
  type NoticeFeed,
  type NoticeFeedQuery,
  type NoticeList,
  type NoticeListQuery,
  type NoticeReadResult,
  type PublishNoticeInput,
  type UpdateNoticeInput,
} from "@sms/contracts";
import { hasPermission } from "@sms/contracts/permissions";
import {
  CurrentTenant,
  type CurrentTenantData,
} from "../../common/decorators/current-tenant.decorator.js";
import {
  CurrentUser,
  type CurrentUserData,
} from "../../common/decorators/current-user.decorator.js";
import { RequirePermission } from "../../common/decorators/require-permission.decorator.js";
import {
  requireSchoolId,
  requireUserId,
  requireUuid,
  tenantCtxOf,
} from "../../common/http/tenant-helpers.js";
import { NoticesService, type NoticesCaller } from "./notices.service.js";

function callerOf(user: CurrentUserData): NoticesCaller {
  return { userId: requireUserId(user), role: user.role };
}

/**
 * Notices endpoints (P12-02, AppFlow §5.9, US-060). Readers use the
 * audience-authorised cursor feed (`notices.read`); the composer, publish /
 * schedule and attachment linking need `notices.publish`.
 */
@Controller("notices")
export class NoticesController {
  constructor(
    @Inject(NoticesService) private readonly notices: NoticesService,
  ) {}

  @RequirePermission("notices.read")
  @Get("feed")
  feed(
    @Query({ schema: NoticeFeedQuerySchema }) query: NoticeFeedQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<NoticeFeed> {
    return this.notices.feed(tenantCtxOf(tenant, user), callerOf(user), query);
  }

  @RequirePermission("notices.publish")
  @Get()
  list(
    @Query({ schema: NoticeListQuerySchema }) query: NoticeListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<NoticeList> {
    return this.notices.list(tenantCtxOf(tenant, user), query);
  }

  @RequirePermission("notices.publish")
  @Post()
  create(
    @Body({ schema: CreateNoticeSchema }) body: CreateNoticeInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Notice> {
    return this.notices.create(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      body,
    );
  }

  @RequirePermission("notices.read")
  @Get(":id")
  get(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Notice> {
    const canPublish =
      user.role !== undefined && hasPermission(user.role, "notices.publish");
    return this.notices.get(
      tenantCtxOf(tenant, user),
      callerOf(user),
      requireUuid(id),
      canPublish,
    );
  }

  @RequirePermission("notices.publish")
  @Patch(":id")
  update(
    @Param("id") id: string,
    @Body({ schema: UpdateNoticeSchema }) body: UpdateNoticeInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Notice> {
    return this.notices.update(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("notices.publish")
  @Delete(":id")
  remove(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Notice> {
    return this.notices.remove(
      tenantCtxOf(tenant, user),
      callerOf(user),
      requireUuid(id),
    );
  }

  @RequirePermission("notices.publish")
  @Post(":id/publish")
  publish(
    @Param("id") id: string,
    @Body({ schema: PublishNoticeSchema }) body: PublishNoticeInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Notice> {
    return this.notices.publish(
      tenantCtxOf(tenant, user),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("notices.publish")
  @Post(":id/archive")
  archive(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Notice> {
    return this.notices.archive(
      tenantCtxOf(tenant, user),
      callerOf(user),
      requireUuid(id),
    );
  }

  @RequirePermission("notices.read")
  @Post(":id/read")
  markRead(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<NoticeReadResult> {
    return this.notices.markRead(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      callerOf(user),
      requireUuid(id),
    );
  }

  @RequirePermission("notices.publish")
  @Post(":id/attachments")
  attach(
    @Param("id") id: string,
    @Body({ schema: AttachNoticeFileSchema }) body: AttachNoticeFileInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Notice> {
    return this.notices.attach(
      tenantCtxOf(tenant, user),
      callerOf(user),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("notices.publish")
  @Delete(":id/attachments/:fileId")
  detach(
    @Param("id") id: string,
    @Param("fileId") fileId: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Notice> {
    return this.notices.detach(
      tenantCtxOf(tenant, user),
      callerOf(user),
      requireUuid(id),
      requireUuid(fileId),
    );
  }
}
