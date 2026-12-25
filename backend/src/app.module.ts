import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AuditModule } from "./common/audit/audit.module.js";
import { RequestContextModule } from "./common/context/context.module.js";
import { IdempotencyModule } from "./common/idempotency/idempotency.module.js";
import { AppThrottlerModule } from "./common/throttle/throttle.module.js";
import { AppThrottlerGuard } from "./common/throttle/throttler.guard.js";
import { AppLoggingModule } from "./common/logging/logging.module.js";
import { AppConfigModule } from "./config/config.module.js";
import { DatabaseModule } from "./database/database.module.js";
import { HealthController } from "./health/health.controller.js";
import { HealthService } from "./health/health.service.js";
import { AcademicsModule } from "./modules/academics/academics.module.js";
import { AdmissionsModule } from "./modules/admissions/admissions.module.js";
import { AttendanceModule } from "./modules/attendance/attendance.module.js";
import { PromotionsModule } from "./modules/promotions/promotions.module.js";
import { FeesModule } from "./modules/fees/fees.module.js";
import { ExamsModule } from "./modules/exams/exams.module.js";
import { AuthModule } from "./modules/auth/auth.module.js";
import { CsrfGuard } from "./modules/auth/guards/csrf.guard.js";
import { PermissionGuard } from "./modules/auth/guards/permission.guard.js";
import { SessionGuard } from "./modules/auth/guards/session.guard.js";
import { VerifiedEmailGuard } from "./modules/auth/guards/verified-email.guard.js";
import { MailModule } from "./modules/mail/mail.module.js";
import { SchoolsModule } from "./modules/schools/schools.module.js";
import { StudentsModule } from "./modules/students/students.module.js";
import { TeachersModule } from "./modules/teachers/teachers.module.js";
import { FilesModule } from "./modules/files/files.module.js";
import { DashboardModule } from "./modules/dashboard/dashboard.module.js";
import { NoticesModule } from "./modules/notices/notices.module.js";
import { ReportsModule } from "./modules/reports/reports.module.js";
import { MembershipsModule } from "./modules/memberships/memberships.module.js";
import { PlatformModule } from "./modules/platform/platform.module.js";
import { PlatformAdminGuard } from "./modules/platform/platform-admin.guard.js";
import { InvitationsModule } from "./modules/memberships/invitations.module.js";
import { TenantGuard } from "./modules/memberships/tenant.guard.js";
import { SchedulerModule } from "./scheduler/scheduler.module.js";

@Module({
  imports: [
    AppConfigModule,
    AppLoggingModule,
    RequestContextModule,
    AppThrottlerModule,
    DatabaseModule,
    IdempotencyModule,
    AuditModule,
    MailModule,
    AuthModule,
    SchoolsModule,
    AcademicsModule,
    AdmissionsModule,
    AttendanceModule,
    PromotionsModule,
    FeesModule,
    ExamsModule,
    StudentsModule,
    TeachersModule,
    MembershipsModule,
    InvitationsModule,
    FilesModule,
    NoticesModule,
    DashboardModule,
    ReportsModule,
    PlatformModule,
    SchedulerModule,
  ],
  controllers: [HealthController],
  providers: [
    HealthService,
    // Pipeline order (TRD §3.3): session -> CSRF -> tenant -> verified email
    // -> permission -> throttler.
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: TenantGuard },
    { provide: APP_GUARD, useClass: VerifiedEmailGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_GUARD, useClass: PlatformAdminGuard },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
  ],
})
export class AppModule {}
