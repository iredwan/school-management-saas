import { Module } from "@nestjs/common";
import { AuditModule } from "../../common/audit/audit.module.js";
import { DatabaseModule } from "../../database/database.module.js";
import { AuthModule } from "../auth/auth.module.js";
import { InvitationsController } from "./invitations.controller.js";
import { InvitationsRepository } from "./invitations.repository.js";
import { InvitationsService } from "./invitations.service.js";

/** Invitations module (P5-04). */
@Module({
  imports: [DatabaseModule, AuthModule, AuditModule],
  controllers: [InvitationsController],
  providers: [InvitationsRepository, InvitationsService],
  exports: [InvitationsService],
})
export class InvitationsModule {}
