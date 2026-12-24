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
  AssignClassSubjectSchema,
  ClassListQuerySchema,
  CreateClassSchema,
  UpdateClassSchema,
  type AssignClassSubjectInput,
  type Class,
  type ClassList,
  type ClassListQuery,
  type ClassSubjectList,
  type CreateClassInput,
  type UpdateClassInput,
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
 * Classes and their subject links (P7-02, 05_Schema §3.3). Reading is open to
 * any active member; all mutations require School Admin (`users.manage`).
 */
@Controller("classes")
export class ClassesController {
  constructor(
    @Inject(AcademicsService) private readonly academics: AcademicsService,
  ) {}

  @Authenticated()
  @Get()
  list(
    @Query({ schema: ClassListQuerySchema }) query: ClassListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<ClassList> {
    return this.academics.listClasses(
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
  ): Promise<Class> {
    return this.academics.getClass(tenantCtxOf(tenant, user), requireUuid(id));
  }

  @RequirePermission("users.manage")
  @Post()
  @HttpCode(201)
  @Audit({ action: "class.created", targetType: "class" })
  create(
    @Body({ schema: CreateClassSchema }) body: CreateClassInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Class> {
    return this.academics.createClass(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      body,
    );
  }

  @RequirePermission("users.manage")
  @Patch(":id")
  @Audit({ action: "class.updated", targetType: "class" })
  update(
    @Param("id") id: string,
    @Body({ schema: UpdateClassSchema }) body: UpdateClassInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Class> {
    return this.academics.updateClass(
      tenantCtxOf(tenant, user),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("users.manage")
  @Delete(":id")
  @Audit({ action: "class.deleted", targetType: "class" })
  remove(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Class> {
    return this.academics.deleteClass(
      tenantCtxOf(tenant, user),
      requireUuid(id),
    );
  }

  @Authenticated()
  @Get(":id/subjects")
  listSubjects(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<ClassSubjectList> {
    return this.academics.listClassSubjects(
      tenantCtxOf(tenant, user),
      requireUuid(id),
    );
  }

  @RequirePermission("users.manage")
  @Post(":id/subjects")
  @HttpCode(200)
  @Audit({ action: "class.subject_assigned", targetType: "class" })
  assignSubject(
    @Param("id") id: string,
    @Body({ schema: AssignClassSubjectSchema })
    body: AssignClassSubjectInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<ClassSubjectList> {
    return this.academics.assignClassSubject(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("users.manage")
  @Delete(":id/subjects/:subjectId")
  @Audit({ action: "class.subject_removed", targetType: "class" })
  unassignSubject(
    @Param("id") id: string,
    @Param("subjectId") subjectId: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<ClassSubjectList> {
    return this.academics.unassignClassSubject(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      requireUuid(id),
      requireUuid(subjectId),
    );
  }
}
