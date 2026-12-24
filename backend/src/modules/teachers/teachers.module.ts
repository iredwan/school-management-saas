import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module.js";
import { TeachersController } from "./teachers.controller.js";
import { TeachersRepository } from "./teachers.repository.js";
import { TeachersService } from "./teachers.service.js";

/**
 * Teachers module (P8-05/P8-04): teacher profiles, the optional login link,
 * class/section/subject assignments and the photo link (05_Schema §3.4).
 */
@Module({
  imports: [DatabaseModule],
  controllers: [TeachersController],
  providers: [TeachersRepository, TeachersService],
  exports: [TeachersService],
})
export class TeachersModule {}
