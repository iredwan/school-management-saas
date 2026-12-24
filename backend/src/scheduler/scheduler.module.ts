import { Module } from "@nestjs/common";
import { ScheduleModule } from "@nestjs/schedule";
import { DatabaseModule } from "../database/database.module.js";
import { StorageModule } from "../storage/storage.module.js";
import { FileCleanupService } from "./file-cleanup.service.js";
import { PurgeService } from "./purge.service.js";

/**
 * In-process scheduler (ADR-007): P2-13 `purge-expired`, P6-06 file cleanup.
 */
@Module({
  imports: [ScheduleModule.forRoot(), DatabaseModule, StorageModule],
  providers: [PurgeService, FileCleanupService],
  exports: [PurgeService, FileCleanupService],
})
export class SchedulerModule {}
