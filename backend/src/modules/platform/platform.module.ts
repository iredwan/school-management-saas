import { Module } from "@nestjs/common";
import { AuditModule } from "../../common/audit/audit.module.js";
import { DatabaseModule } from "../../database/database.module.js";
import { AuthModule } from "../auth/auth.module.js";
import { PlatformController } from "./platform.controller.js";
import { PlatformRepository } from "./platform.repository.js";
import { PlatformService } from "./platform.service.js";

/**
 * Platform administration module (P14-01): schools approve/suspend/archive,
 * global user search, cross-tenant audit feed and Super Admin support mode.
 */
@Module({
  imports: [DatabaseModule, AuditModule, AuthModule],
  controllers: [PlatformController],
  providers: [PlatformRepository, PlatformService],
  exports: [PlatformService],
})
export class PlatformModule {}
