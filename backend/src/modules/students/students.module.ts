import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module.js";
import { StudentsController } from "./students.controller.js";
import { StudentsRepository } from "./students.repository.js";
import { StudentsService } from "./students.service.js";

/**
 * Students module (P8-03/P8-04): students, guardians, enrollments and the
 * student photo link (05_Schema §3.4).
 */
@Module({
  imports: [DatabaseModule],
  controllers: [StudentsController],
  providers: [StudentsRepository, StudentsService],
  exports: [StudentsService],
})
export class StudentsModule {}
