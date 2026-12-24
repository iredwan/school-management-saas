import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module.js";
import { AcademicYearsController } from "./academic-years.controller.js";
import { AcademicsRepository } from "./academics.repository.js";
import { AcademicsService } from "./academics.service.js";
import { ClassesController } from "./classes.controller.js";
import { SectionsController } from "./sections.controller.js";
import { SubjectsController } from "./subjects.controller.js";

/**
 * Academics module (P7-01/P7-02): academic years, classes, sections, subjects
 * and class ↔ subject links (05_Schema §3.3).
 */
@Module({
  imports: [DatabaseModule],
  controllers: [
    AcademicYearsController,
    ClassesController,
    SectionsController,
    SubjectsController,
  ],
  providers: [AcademicsRepository, AcademicsService],
  exports: [AcademicsService],
})
export class AcademicsModule {}
