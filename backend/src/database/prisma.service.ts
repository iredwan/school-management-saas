import { Inject, Injectable, type OnModuleDestroy } from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "../generated/prisma/client.js";
import { forTenant, type TenantClient } from "./tenant-client.js";
import type { TenantCtx } from "./tenant-context.js";
import { tenantTransaction } from "./tenant-transaction.js";

/** DI token for the PrismaClient constructor options (adapter + pool). */
export const PRISMA_CLIENT_OPTIONS = Symbol("PRISMA_CLIENT_OPTIONS");

/**
 * Runtime connection options (TRD §8, ADR-012): DATABASE_URL connects as
 * `sms_app` (no DDL, no BYPASSRLS, subject to RLS). The migration connection
 * (sms_owner) is MIGRATION_DATABASE_URL and is used only by prisma.config.ts.
 * Pool size 5 is the ADR-012-proven value.
 */
export function buildPrismaClientOptions(
  env: NodeJS.ProcessEnv = process.env,
): Prisma.PrismaClientOptions {
  const connectionString = env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is required: the runtime connection string for the sms_app role (see .env.example)",
    );
  }
  return { adapter: new PrismaPg({ connectionString, max: 5 }) };
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(
    @Inject(PRISMA_CLIENT_OPTIONS) options: Prisma.PrismaClientOptions,
  ) {
    super(options);
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /** Tenant-scoped client for model operations (TRD §3.4). */
  forTenant(ctx: TenantCtx): TenantClient {
    return forTenant(this, ctx);
  }

  /** Interactive tenant transaction for multi-statement units and raw SQL. */
  tenantTransaction<T>(
    ctx: TenantCtx,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return tenantTransaction(this, ctx, fn);
  }
}
