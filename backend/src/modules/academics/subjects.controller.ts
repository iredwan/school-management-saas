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
  CreateSubjectSchema,
  SubjectListQuerySchema,
  UpdateSubjectSchema,
  type CreateSubjectInput,
  type Subject,
  type SubjectList,
  type SubjectListQuery,
  type UpdateSubjectInput,
} from "@sms/contracts";
import { Audit } from "../../common/decorators/audit.decorator.js";
import { Authenticated } from "../../common/decorators/authenticated.decorator.js";
import {
  CurrentTenant,
  type CurrentTenantData,
} from "../../common/decorators/current-tenant.decorator.js";
import {
  CurrentUser,
  type CurrentUserData,
} from "../../common/decorators/current-user.decorator.js";
import { RequirePermission } from "../../common/decorators/require-permission.decorator.js";
import { AcademicsService } from "./academics.service.js";
import {
  requireSchoolId,
  requireUuid,
  tenantCtxOf,
} from "./academics.helpers.js";

/**
 * Subjects (P7-02). Reading is open to any active member; mutations require
 * School Admin (`users.manage`). A subject linked to a class cannot be
 * deleted — deactivate it instead.
 */
@Controller("subjects")
export class SubjectsController {
  constructor(
    @Inject(AcademicsService) private readonly academics: AcademicsService,
  ) {}

  @Authenticated()
  @Get()
  list(
    @Query({ schema: SubjectListQuerySchema }) query: SubjectListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<SubjectList> {
    return this.academics.listSubjects(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      query,
    );
  }

  @Authenticated()
  @Get(":id")
  getOne(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Subject> {
    return this.academics.getSubject(
      tenantCtxOf(tenant, user),
      requireUuid(id),
    );
  }

  @RequirePermission("users.manage")
  @Post()
  @HttpCode(201)
  @Audit({ action: "subject.created", targetType: "subject" })
  create(
    @Body({ schema: CreateSubjectSchema }) body: CreateSubjectInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Subject> {
    return this.academics.createSubject(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      body,
    );
  }

  @RequirePermission("users.manage")
  @Patch(":id")
  @Audit({ action: "subject.updated", targetType: "subject" })
  update(
    @Param("id") id: string,
    @Body({ schema: UpdateSubjectSchema }) body: UpdateSubjectInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Subject> {
    return this.academics.updateSubject(
      tenantCtxOf(tenant, user),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("users.manage")
  @Delete(":id")
  @Audit({ action: "subject.deleted", targetType: "subject" })
  remove(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Subject> {
    return this.academics.deleteSubject(
      tenantCtxOf(tenant, user),
      requireUuid(id),
    );
  }
}
