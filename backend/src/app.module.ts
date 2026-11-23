import { Module } from "@nestjs/common";
import { SpikeDiModule } from "./spike/di/spike-di.module.js";
import { HealthController } from "./health/health.controller.js";
import { HealthService } from "./health/health.service.js";

@Module({
  imports: [SpikeDiModule],
  controllers: [HealthController],
  providers: [HealthService],
})
export class AppModule {}
