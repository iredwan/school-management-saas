import { Module } from "@nestjs/common";
import { AuditModule } from "../../common/audit/audit.module.js";
import { DatabaseModule } from "../../database/database.module.js";
import { FeesController } from "./fees.controller.js";
import { FeesRepository } from "./fees.repository.js";
import { FeesService } from "./fees.service.js";

/**
 * Fees & payments module (P10-02..P10-06): fee setup, invoices, payment
 * recording/verification/allocation/reversal and the finance lists.
 */
@Module({
  imports: [DatabaseModule, AuditModule],
  controllers: [FeesController],
  providers: [FeesRepository, FeesService],
  exports: [FeesService],
})
export class FeesModule {}
