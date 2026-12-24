import { Module } from "@nestjs/common";
import { AuditModule } from "../../common/audit/audit.module.js";
import { DatabaseModule } from "../../database/database.module.js";
import { ExamsController } from "./exams.controller.js";
import { ExamsRepository } from "./exams.repository.js";
import { ExamsService } from "./exams.service.js";

/**
 * Exams & results module (P11-02..P11-06): grading scales, exam CRUD and the
 * exam status machine, marks entry, result calculation/preview/publish,
 * published-result corrections and the results list.
 */
@Module({
  imports: [DatabaseModule, AuditModule],
  controllers: [ExamsController],
  providers: [ExamsRepository, ExamsService],
  exports: [ExamsService],
})
export class ExamsModule {}
