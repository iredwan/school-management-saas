import { Module } from "@nestjs/common";
import { EchoController } from "./spike/echo.controller.js";
import { HealthController } from "./health/health.controller.js";
import { HealthService } from "./health/health.service.js";

@Module({
  controllers: [HealthController, EchoController],
  providers: [HealthService],
})
export class AppModule {}
