import { Module } from "@nestjs/common";
import { AuditModule } from "../../common/audit/audit.module.js";
import { DatabaseModule } from "../../database/database.module.js";
import { AuthModule } from "../auth/auth.module.js";
import { UsersController } from "./users.controller.js";
import { UsersRepository } from "./users.repository.js";
import { UsersService } from "./users.service.js";

/**
 * Memberships module (P5-02 tenant guard, P5-03 users list, P5-05 role /
 * suspend / reactivate / remove). Invitations live in InvitationsModule
 * (P5-04).
 */
@Module({
  imports: [DatabaseModule, AuthModule, AuditModule],
  controllers: [UsersController],
  providers: [UsersRepository, UsersService],
  exports: [UsersService],
})
export class MembershipsModule {}
