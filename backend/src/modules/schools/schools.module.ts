import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module.js";
import { SchoolsController } from "./schools.controller.js";
import { SchoolsRepository } from "./schools.repository.js";
import { SchoolsService } from "./schools.service.js";

/** Schools module (P5-01): current school profile + settings. */
@Module({
  imports: [DatabaseModule],
  controllers: [SchoolsController],
  providers: [SchoolsRepository, SchoolsService],
  exports: [SchoolsService],
})
export class SchoolsModule {}
