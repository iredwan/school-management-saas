import { Inject, Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service.js";
import { pingDatabase } from "../database/tenant-raw.js";

/** Health probes (P2-10). `/health/live` never touches the database. */
@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  getLive(): { status: "ok" } {
    return { status: "ok" };
  }

  /**
   * Readiness: pings the database. Any failure becomes `false` (the controller
   * answers 503 with a generic body — never the driver/DB error details).
   */
  async checkReady(): Promise<boolean> {
    try {
      await pingDatabase(this.db);
      return true;
    } catch (error) {
      const reason = error instanceof Error ? error.name : "unknown";
      this.logger.warn(
        `Readiness check failed: database ping failed (${reason})`,
      );
      return false;
    }
  }
}
