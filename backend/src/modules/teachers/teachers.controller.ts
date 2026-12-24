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
  CreateTeacherAssignmentSchema,
  CreateTeacherSchema,
  TeacherListQuerySchema,
  TeacherPhotoSchema,
  UpdateTeacherSchema,
  type CreateTeacherAssignmentInput,
  type CreateTeacherInput,
  type Teacher,
  type TeacherAssignmentList,
  type TeacherList,
  type TeacherListQuery,
  type TeacherPhotoInput,
  type UpdateTeacherInput,
} from "@sms/contracts";
import { Audit } from "../../common/decorators/audit.decorator.js";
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
  requireUuid,
  tenantCtxOf,
} from "../../common/http/tenant-helpers.js";
import { TeachersService } from "./teachers.service.js";

/**
 * Teachers and assignments endpoints (P8-05/P8-04, 05_Schema §3.4, US-022).
 * Reading requires `teachers.read`; mutations require `teachers.write`.
 */
@Controller("teachers")
export class TeachersController {
  constructor(
    @Inject(TeachersService) private readonly teachers: TeachersService,
  ) {}

  @RequirePermission("teachers.read")
  @Get()
  list(
    @Query({ schema: TeacherListQuerySchema }) query: TeacherListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<TeacherList> {
    return this.teachers.listTeachers(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      query,
    );
  }

  @RequirePermission("teachers.read")
  @Get(":id")
  getOne(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Teacher> {
    return this.teachers.getTeacher(tenantCtxOf(tenant, user), requireUuid(id));
  }

  @RequirePermission("teachers.write")
  @Post()
  @HttpCode(201)
  @Audit({ action: "teacher.created", targetType: "teacher" })
  create(
    @Body({ schema: CreateTeacherSchema }) body: CreateTeacherInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Teacher> {
    return this.teachers.createTeacher(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      body,
    );
  }

  @RequirePermission("teachers.write")
  @Patch(":id")
  @Audit({ action: "teacher.updated", targetType: "teacher" })
  update(
    @Param("id") id: string,
    @Body({ schema: UpdateTeacherSchema }) body: UpdateTeacherInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Teacher> {
    return this.teachers.updateTeacher(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("teachers.write")
  @Post(":id/deactivate")
  @HttpCode(200)
  @Audit({ action: "teacher.deactivated", targetType: "teacher" })
  deactivate(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Teacher> {
    return this.teachers.setActive(
      tenantCtxOf(tenant, user),
      requireUuid(id),
      false,
    );
  }

  @RequirePermission("teachers.write")
  @Post(":id/reactivate")
  @HttpCode(200)
  @Audit({ action: "teacher.reactivated", targetType: "teacher" })
  reactivate(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Teacher> {
    return this.teachers.setActive(
      tenantCtxOf(tenant, user),
      requireUuid(id),
      true,
    );
  }

  @RequirePermission("teachers.write")
  @Post(":id/photo")
  @HttpCode(200)
  @Audit({ action: "teacher.photo_updated", targetType: "teacher" })
  setPhoto(
    @Param("id") id: string,
    @Body({ schema: TeacherPhotoSchema }) body: TeacherPhotoInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Teacher> {
    return this.teachers.setPhoto(
      tenantCtxOf(tenant, user),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("teachers.read")
  @Get(":id/assignments")
  listAssignments(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<TeacherAssignmentList> {
    return this.teachers.listAssignments(
      tenantCtxOf(tenant, user),
      requireUuid(id),
    );
  }

  @RequirePermission("teachers.write")
  @Post(":id/assignments")
  @HttpCode(200)
  @Audit({ action: "teacher.assignment_added", targetType: "teacher" })
  createAssignment(
    @Param("id") id: string,
    @Body({ schema: CreateTeacherAssignmentSchema })
    body: CreateTeacherAssignmentInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<TeacherAssignmentList> {
    return this.teachers.createAssignment(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("teachers.write")
  @Delete(":id/assignments/:assignmentId")
  @Audit({ action: "teacher.assignment_removed", targetType: "teacher" })
  removeAssignment(
    @Param("id") id: string,
    @Param("assignmentId") assignmentId: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<TeacherAssignmentList> {
    return this.teachers.removeAssignment(
      tenantCtxOf(tenant, user),
      requireUuid(id),
      requireUuid(assignmentId),
    );
  }
}
