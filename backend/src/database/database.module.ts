import { Module } from "@nestjs/common";
import {
  PRISMA_CLIENT_OPTIONS,
  PrismaService,
  buildPrismaClientOptions,
} from "./prisma.service.js";

/**
 * Database module (TRD §2): provides the runtime PrismaService (sms_app
 * connection via the pg adapter). Missing DATABASE_URL fails at bootstrap
 * with a clear message (fail-fast; the full Zod env schema lands in P2-01).
 */
@Module({
  providers: [
    {
      provide: PRISMA_CLIENT_OPTIONS,
      useFactory: () => buildPrismaClientOptions(),
    },
    PrismaService,
  ],
  exports: [PrismaService],
})
export class DatabaseModule {}
