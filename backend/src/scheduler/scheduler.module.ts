import { Module } from "@nestjs/common";
import { ScheduleModule } from "@nestjs/schedule";
import { DatabaseModule } from "../database/database.module.js";
import { PurgeService } from "./purge.service.js";

/** In-process scheduler (ADR-007); P2-13 adds the `purge-expired` cron. */
@Module({
  imports: [ScheduleModule.forRoot(), DatabaseModule],
  providers: [PurgeService],
  exports: [PurgeService],
})
export class SchedulerModule {}
