import { Module } from "@nestjs/common";
import { AuditModule } from "../../common/audit/audit.module.js";
import { DatabaseModule } from "../../database/database.module.js";
import { NoticesController } from "./notices.controller.js";
import { NoticesRepository } from "./notices.repository.js";
import { NoticesService } from "./notices.service.js";

/**
 * Notices module (P12-01/P12-02): notice CRUD, audience targeting,
 * publish/schedule, cursor feed and file-attachment linking.
 */
@Module({
  imports: [DatabaseModule, AuditModule],
  controllers: [NoticesController],
  providers: [NoticesRepository, NoticesService],
  exports: [NoticesService, NoticesRepository],
})
export class NoticesModule {}
