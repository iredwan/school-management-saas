import { Module } from "@nestjs/common";
import { AuditModule } from "../../common/audit/audit.module.js";
import { DatabaseModule } from "../../database/database.module.js";
import { AuthController } from "./auth.controller.js";
import { AuthRepository } from "./auth.repository.js";
import { AuthService } from "./auth.service.js";
import {
  GOOGLE_OIDC,
  HttpGoogleOidcClient,
} from "./google/google-oidc.client.js";
import { OtpService } from "./otp/otp.service.js";
import { PasswordService } from "./password/password.service.js";
import { SessionService } from "./session/session.service.js";
import { TotpService } from "./totp/totp.service.js";

/**
 * AuthModule (P3): auth controllers, services and the global-table
 * repository. Guards are bound in AppModule (APP_GUARD) in pipeline order.
 */
@Module({
  imports: [DatabaseModule, AuditModule],
  controllers: [AuthController],
  providers: [
    AuthRepository,
    PasswordService,
    OtpService,
    SessionService,
    TotpService,
    AuthService,
    { provide: GOOGLE_OIDC, useClass: HttpGoogleOidcClient },
  ],
  exports: [
    AuthRepository,
    PasswordService,
    OtpService,
    SessionService,
    TotpService,
    AuthService,
  ],
})
export class AuthModule {}
