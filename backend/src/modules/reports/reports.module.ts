import { Module } from "@nestjs/common";
import { AuditModule } from "../../common/audit/audit.module.js";
import { DatabaseModule } from "../../database/database.module.js";
import { StorageModule } from "../../storage/storage.module.js";
import { ReportsController } from "./reports.controller.js";
import { ReportsRepository } from "./reports.repository.js";
import { ReportsService } from "./reports.service.js";

/**
 * Reports & CSV exports module (P13-01/P13-02, US-063, AppFlow §5.10).
 * Export files are stored through the local `StorageDriver` (ADR-013) and
 * only ever downloaded through the authorised endpoint.
 */
@Module({
  imports: [DatabaseModule, AuditModule, StorageModule],
  controllers: [ReportsController],
  providers: [ReportsRepository, ReportsService],
  exports: [ReportsService, ReportsRepository],
})
export class ReportsModule {}
