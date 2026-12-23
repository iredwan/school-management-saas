import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module.js";
import { AuthController } from "./auth.controller.js";
import { AuthRepository } from "./auth.repository.js";
import { OtpService } from "./otp/otp.service.js";
import { PasswordService } from "./password/password.service.js";
import { SessionService } from "./session/session.service.js";

/**
 * AuthModule (P3): auth controllers, services and the global-table
 * repository. Guards are bound in AppModule (APP_GUARD) in pipeline order.
 */
@Module({
  imports: [DatabaseModule],
  controllers: [AuthController],
  providers: [AuthRepository, PasswordService, OtpService, SessionService],
  exports: [AuthRepository, PasswordService, OtpService, SessionService],
})
export class AuthModule {}
