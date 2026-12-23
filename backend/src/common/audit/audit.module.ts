import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module.js";
import { AuditInterceptor } from "./audit.interceptor.js";
import { AuditService } from "./audit.service.js";

/**
 * Audit providers (P2-09). `AuditInterceptor` is attached globally by
 * `configureApp` (after the envelope and idempotency interceptors) when this
 * module is loaded; handlers opt in with `@Audit({ action, targetType })`.
 */
@Module({
  imports: [DatabaseModule],
  providers: [AuditService, AuditInterceptor],
  exports: [AuditService, AuditInterceptor],
})
export class AuditModule {}
