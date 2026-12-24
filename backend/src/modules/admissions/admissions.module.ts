import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module.js";
import { AdmissionsController } from "./admissions.controller.js";
import { AdmissionsRepository } from "./admissions.repository.js";
import { AdmissionsService } from "./admissions.service.js";

/**
 * Admissions module (P8-06): admission applications, the status machine and
 * the approve-to-student transaction (05_Schema §3.5).
 */
@Module({
  imports: [DatabaseModule],
  controllers: [AdmissionsController],
  providers: [AdmissionsRepository, AdmissionsService],
  exports: [AdmissionsService],
})
export class AdmissionsModule {}
