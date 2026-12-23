import { Inject, Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { PrismaService } from "../database/prisma.service.js";
import { tryPurgeExpired, type PurgeResult } from "../database/tenant-raw.js";

/**
 * Expired-row housekeeping (P2-13, 05_Schema §5/§8). Hourly cron, guarded by
 * a transaction-scoped advisory lock so multiple runs never stack. The SQL
 * function `app.purge_expired()` deletes expired sessions/OTPs/reset tokens/
 * OAuth flow states (7 days after expiry) and expired idempotency keys.
 */
@Injectable()
export class PurgeService {
  private readonly logger = new Logger(PurgeService.name);

  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  @Cron(CronExpression.EVERY_HOUR, { name: "purge-expired" })
  async handleCron(): Promise<void> {
    try {
      const result = await this.runOnce();
      if (result.ran) {
        this.logger.log(`purge_expired: removed ${result.deleted} row(s)`);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.name : "unknown";
      this.logger.error(`purge_expired failed (${reason})`);
    }
  }

  /** One run; returns whether the lock was acquired and how many rows went. */
  runOnce(): Promise<PurgeResult> {
    return tryPurgeExpired(this.db);
  }
}
