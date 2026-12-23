import { Controller, Get, Inject, Res } from "@nestjs/common";
import type { Response } from "express";
import { Public } from "../common/decorators/public.decorator.js";
import { RawResponse } from "../common/decorators/raw-response.decorator.js";
import { SkipRateLimit } from "../common/throttle/throttle.config.js";
import { HealthService } from "./health.service.js";

@Public()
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

  /** Ready only when the database answers; 503 body is generic (no details). */
  @RawResponse()
  @Get("ready")
  async getReady(
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ status: "ok" | "unavailable" }> {
    const ready = await this.healthService.checkReady();
    if (!ready) res.status(503);
    return { status: ready ? "ok" : "unavailable" };
  }
}
