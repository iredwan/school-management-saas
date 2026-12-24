import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import {
  CreateStudentSchema,
  DuplicateSuspectQuerySchema,
  StudentListQuerySchema,
  StudentPhotoSchema,
  UpdateStudentSchema,
  type CreateStudentInput,
  type DuplicateSuspectList,
  type DuplicateSuspectQuery,
  type EnrollmentList,
  type Student,
  type StudentList,
  type StudentListQuery,
  type StudentPhotoInput,
  type UpdateStudentInput,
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
  requireUserId,
  requireUuid,
  tenantCtxOf,
} from "../../common/http/tenant-helpers.js";
import { StudentsService } from "./students.service.js";

/**
 * Students endpoints (P8-03/P8-04, 05_Schema §3.4, US-020/US-021).
 * Reading requires `students.read` (teachers additionally only see the
 * classes/sections they are assigned to); every mutation requires
 * `students.write`.
 */
@Controller("students")
export class StudentsController {
  constructor(
    @Inject(StudentsService) private readonly students: StudentsService,
  ) {}

  @RequirePermission("students.read")
  @Get()
  list(
    @Query({ schema: StudentListQuerySchema }) query: StudentListQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<StudentList> {
    return this.students.listStudents(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      query,
      user.role,
      requireUserId(user),
    );
  }

  @RequirePermission("students.read")
  @Get("duplicate-suspects")
  duplicateSuspects(
    @Query({ schema: DuplicateSuspectQuerySchema })
    query: DuplicateSuspectQuery,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<DuplicateSuspectList> {
    return this.students.duplicateSuspects(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      query,
    );
  }

  @RequirePermission("students.read")
  @Get(":id")
  getOne(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Student> {
    return this.students.getStudent(
      tenantCtxOf(tenant, user),
      requireUuid(id),
      user.role,
      requireUserId(user),
    );
  }

  @RequirePermission("students.read")
  @Get(":id/enrollments")
  listEnrollments(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<EnrollmentList> {
    return this.students.listEnrollments(
      tenantCtxOf(tenant, user),
      requireUuid(id),
      user.role,
      requireUserId(user),
    );
  }

  @RequirePermission("students.write")
  @Post()
  @HttpCode(201)
  @Audit({ action: "student.created", targetType: "student" })
  create(
    @Body({ schema: CreateStudentSchema }) body: CreateStudentInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Student> {
    return this.students.createStudent(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      body,
    );
  }

  @RequirePermission("students.write")
  @Patch(":id")
  @Audit({ action: "student.updated", targetType: "student" })
  update(
    @Param("id") id: string,
    @Body({ schema: UpdateStudentSchema }) body: UpdateStudentInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Student> {
    return this.students.updateStudent(
      tenantCtxOf(tenant, user),
      requireSchoolId(tenant.schoolId),
      requireUuid(id),
      body,
    );
  }

  @RequirePermission("students.write")
  @Post(":id/deactivate")
  @HttpCode(200)
  @Audit({ action: "student.deactivated", targetType: "student" })
  deactivate(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Student> {
    return this.students.setActive(
      tenantCtxOf(tenant, user),
      requireUuid(id),
      false,
    );
  }

  @RequirePermission("students.write")
  @Post(":id/reactivate")
  @HttpCode(200)
  @Audit({ action: "student.reactivated", targetType: "student" })
  reactivate(
    @Param("id") id: string,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Student> {
    return this.students.setActive(
      tenantCtxOf(tenant, user),
      requireUuid(id),
      true,
    );
  }

  @RequirePermission("students.write")
  @Post(":id/photo")
  @HttpCode(200)
  @Audit({ action: "student.photo_updated", targetType: "student" })
  setPhoto(
    @Param("id") id: string,
    @Body({ schema: StudentPhotoSchema }) body: StudentPhotoInput,
    @CurrentTenant() tenant: CurrentTenantData,
    @CurrentUser() user: CurrentUserData,
  ): Promise<Student> {
    return this.students.setPhoto(
      tenantCtxOf(tenant, user),
      requireUuid(id),
      body,
    );
  }
}
