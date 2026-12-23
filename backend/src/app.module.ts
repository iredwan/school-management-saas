import { Module } from "@nestjs/common";
import { AppLoggingModule } from "./common/logging/logging.module.js";
import { AppConfigModule } from "./config/config.module.js";
import { DatabaseModule } from "./database/database.module.js";
import { HealthController } from "./health/health.controller.js";
import { HealthService } from "./health/health.service.js";

@Module({
  imports: [AppConfigModule, AppLoggingModule, DatabaseModule],
  controllers: [HealthController],
  providers: [HealthService],
})
export class AppModule {}
