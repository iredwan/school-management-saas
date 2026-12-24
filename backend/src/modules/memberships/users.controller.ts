import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import {
  ChangeRoleSchema,
  UserListQuerySchema,
  type ChangeRoleInput,
  type UserListItem,
  type UserList,
  type UserListQuery,
} from "@sms/contracts";
import {
  CurrentTenant,
  type CurrentTenantData,
} from "../../common/decorators/current-tenant.decorator.js";
import {
  CurrentUser,
  type CurrentUserData,
} from "../../common/decorators/current-user.decorator.js";
import { RequirePermission } from "../../common/decorators/require-permission.decorator.js";
import { AppError } from "../../common/errors/app-error.js";
import { RequestContextService } from "../../common/context/request-context.service.js";
import { isUuid } from "../../common/util/uuid.js";
import { UsersService } from "./users.service.js";

function requireSchool(tenant: CurrentTenantData): string {
  if (tenant.schoolId === undefined) throw new AppError("FORBIDDEN");
  return tenant.schoolId;
}

function requireUuid(id: string): string {
  if (!isUuid(id)) throw new AppError("NOT_FOUND");
  return id;
}

/**
 * School users (P5-03 list, P5-05 membership management). The school always
 * comes from the session-derived tenant context; the actor's own role change
 * and the last-admin rule are refused server-side (Business Spec §11).
 */
@Controller("users")
export class UsersController {
  constructor(
    @Inject(UsersService) private readonly users: UsersService,
    @Inject(RequestContextService)
    private readonly requestContext: RequestContextService,
  ) {}

  @RequirePermission("users.read")
  @Get()
  list(
    @Query({ schema: UserListQuerySchema }) query: UserListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
  ): Promise<UserList> {
    return this.users.list(
      { schoolId: tenant.schoolId },
      requireSchool(tenant),
      query,
    );
  }

  /** Role change with re-authentication (P5-05). */
  @RequirePermission("users.manage")
  @Patch(":id/role")
  changeRole(
    @Param("id") id: string,
    @Body({ schema: ChangeRoleSchema }) body: ChangeRoleInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<UserListItem> {
    if (user.userId === undefined) throw new AppError("UNAUTHENTICATED");
    const sessionId = this.requestContext.sessionId;
    if (sessionId === undefined) throw new AppError("UNAUTHENTICATED");
    return this.users.changeRole(
      { schoolId: tenant.schoolId },
      requireSchool(tenant),
      user.userId,
      sessionId,
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("users.manage")
  @Post(":id/suspend")
  @HttpCode(200)
  suspend(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<UserListItem> {
    if (user.userId === undefined) throw new AppError("UNAUTHENTICATED");
    return this.users.suspend(
      { schoolId: tenant.schoolId },
      requireSchool(tenant),
      user.userId,
      requireUuid(id),
    );
  }

  @RequirePermission("users.manage")
  @Post(":id/reactivate")
  @HttpCode(200)
  reactivate(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<UserListItem> {
    if (user.userId === undefined) throw new AppError("UNAUTHENTICATED");
    return this.users.reactivate(
      { schoolId: tenant.schoolId },
      requireSchool(tenant),
      user.userId,
      requireUuid(id),
    );
  }

  @RequirePermission("users.manage")
  @Delete(":id")
  remove(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<UserListItem> {
    if (user.userId === undefined) throw new AppError("UNAUTHENTICATED");
    return this.users.remove(
      { schoolId: tenant.schoolId },
      requireSchool(tenant),
      user.userId,
      requireUuid(id),
    );
  }
}
