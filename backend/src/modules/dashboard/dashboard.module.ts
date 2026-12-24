import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module.js";
import { DashboardController } from "./dashboard.controller.js";
import { DashboardRepository } from "./dashboard.repository.js";
import { DashboardService } from "./dashboard.service.js";

/**
 * Dashboard & audit feeds (P12-03/P12-04): role-aware summary aggregates,
 * recent-activity cursor feed and the audit-log viewer.
 */
@Module({
  imports: [DatabaseModule],
  controllers: [DashboardController],
  providers: [DashboardRepository, DashboardService],
  exports: [DashboardService],
})
export class DashboardModule {}
