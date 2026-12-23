import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module.js";
import { IdempotencyInterceptor } from "./idempotency.interceptor.js";
import { IdempotencyRepository } from "./idempotency.repository.js";

/**
 * Idempotency providers (P2-08). `IdempotencyInterceptor` is attached
 * globally by `configureApp` when this module is loaded, so route handlers
 * only need `@Idempotent()`.
 */
@Module({
  imports: [DatabaseModule],
  providers: [IdempotencyRepository, IdempotencyInterceptor],
  exports: [IdempotencyRepository, IdempotencyInterceptor],
})
export class IdempotencyModule {}
