import { Module } from "@nestjs/common";
import { AuditModule } from "../../common/audit/audit.module.js";
import { DatabaseModule } from "../../database/database.module.js";
import { AttendanceController } from "./attendance.controller.js";
import { AttendanceRepository } from "./attendance.repository.js";
import { AttendanceService } from "./attendance.service.js";

/**
 * Attendance module (P9-02/P9-03): sessions, bulk record upsert, finalize,
 * reopen, lists and the server-side summary (05_Schema §3.6).
 */
@Module({
  imports: [DatabaseModule, AuditModule],
  controllers: [AttendanceController],
  providers: [AttendanceRepository, AttendanceService],
  exports: [AttendanceService],
})
export class AttendanceModule {}
