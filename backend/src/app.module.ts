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
import { MailModule } from "./modules/mail/mail.module.js";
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
    SchedulerModule,
  ],
  controllers: [HealthController],
  providers: [
    HealthService,
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
  ],
})
export class AppModule {}
