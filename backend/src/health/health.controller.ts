import { Controller, Get, Inject } from "@nestjs/common";
import { RawResponse } from "../common/decorators/raw-response.decorator.js";
import { SkipRateLimit } from "../common/throttle/throttle.config.js";
import { HealthService } from "./health.service.js";

@SkipRateLimit()
@Controller("health")
export class HealthController {
  constructor(
    @Inject(HealthService) private readonly healthService: HealthService,
  ) {}

  @RawResponse()
  @Get("live")
  getLive(): { status: "ok" } {
    return this.healthService.getLive();
  }
}
