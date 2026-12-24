import { Inject, Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { PrismaService } from "../database/prisma.service.js";
import { setTenantContext, tryAdvisoryLock } from "../database/tenant-raw.js";
import {
  STORAGE_DRIVER,
  type StorageDriver,
} from "../storage/storage.types.js";

/** Rows in pending/processing older than this are considered failed uploads. */
export const STALE_UPLOAD_MS = 60 * 60 * 1000;

/** Maximum rows purged per run (the job is idempotent and repeats hourly). */
const BATCH_LIMIT = 500;

export interface FileCleanupResult {
  readonly ran: boolean;
  readonly purgedRows: number;
  readonly removedObjects: number;
}

/**
 * Files housekeeping (P6-06, 05_Schema §8, TRD §3.5):
 *  - soft-deleted files whose purge date has passed are removed from disk and
 *    the metadata row is dropped;
 *  - rows stuck in `pending`/`processing` (crashed uploads) older than
 *    `STALE_UPLOAD_MS` are removed together with any object they left;
 *  - objects on the private disk that no metadata row references are removed
 *    (orphans), using the list-then-read order that cannot race an in-flight
 *    upload (the row is created before the object is written).
 *
 * The whole run happens inside one transaction under a transaction-scoped
 * advisory lock, so a second instance skips instead of stacking work (ADR-007).
 */
@Injectable()
export class FileCleanupService {
  private readonly logger = new Logger(FileCleanupService.name);

  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
  ) {}

  @Cron(CronExpression.EVERY_HOUR, { name: "file-cleanup" })
  async handleCron(): Promise<void> {
    try {
      const result = await this.runOnce();
      if (result.ran && (result.purgedRows > 0 || result.removedObjects > 0)) {
        this.logger.log(
          `file_cleanup: purged ${result.purgedRows} row(s), removed ${result.removedObjects} object(s)`,
        );
      }
    } catch (error) {
      const reason = error instanceof Error ? error.name : "unknown";
      this.logger.error(`file_cleanup failed (${reason})`);
    }
  }

  async runOnce(): Promise<FileCleanupResult> {
    // List disk keys BEFORE reading the database: any object visible here was
    // written after its metadata row was created, so the later DB read sees it.
    const diskKeys = await this.storage.list();

    const outcome = await this.db.$transaction(
      async (tx) => {
        if (!(await tryAdvisoryLock(tx, "app.file_cleanup"))) {
          return { ran: false, purgedKeys: [] as string[], purgedRows: 0 };
        }
        await setTenantContext(tx, { platformMode: true });

        const now = new Date();
        const staleBefore = new Date(now.getTime() - STALE_UPLOAD_MS);
        const stale = await tx.fileAsset.findMany({
          where: {
            OR: [
              { deletedAt: { not: null }, purgeAfter: { lte: now } },
              {
                status: { in: ["pending", "processing"] },
                createdAt: { lt: staleBefore },
              },
            ],
            // A file a report export still points at (FK RESTRICT) must keep
            // its metadata row and bytes: purging it would fail the whole run.
            reportExports: { none: {} },
          },
          include: { variants: { select: { storageKey: true } } },
          take: BATCH_LIMIT,
        });

        const referenced = new Set<string>();
        const files = await tx.fileAsset.findMany({
          select: { storageKey: true },
        });
        for (const file of files) referenced.add(file.storageKey);
        const variants = await tx.fileAssetVariant.findMany({
          select: { storageKey: true },
        });
        for (const variant of variants) referenced.add(variant.storageKey);

        const purgedKeys: string[] = [];
        for (const row of stale) {
          purgedKeys.push(row.storageKey);
          for (const variant of row.variants)
            purgedKeys.push(variant.storageKey);
          // Switch the tenant context to the row's school so the delete
          // policies (tenant_isolation) apply — platform mode stays read-only.
          await setTenantContext(tx, { schoolId: row.schoolId });
          await tx.fileAssetVariant.deleteMany({
            where: { fileId: row.id, schoolId: row.schoolId },
          });
          await tx.fileAsset.deleteMany({
            where: { id: row.id, schoolId: row.schoolId },
          });
        }

        const orphanKeys = diskKeys.filter((key) => !referenced.has(key));
        return {
          ran: true,
          purgedRows: stale.length,
          purgedKeys: [...purgedKeys, ...orphanKeys],
        };
      },
      { timeout: 30_000, maxWait: 5_000 },
    );

    if (!outcome.ran) return { ran: false, purgedRows: 0, removedObjects: 0 };

    let removedObjects = 0;
    for (const key of new Set(outcome.purgedKeys)) {
      try {
        if (await this.storage.remove(key)) removedObjects += 1;
      } catch {
        // A key that cannot be removed stays for the next orphan scan.
      }
    }
    return { ran: true, purgedRows: outcome.purgedRows, removedObjects };
  }
}
