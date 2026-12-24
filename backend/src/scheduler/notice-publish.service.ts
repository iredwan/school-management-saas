import { Inject, Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { NoticesService } from "../modules/notices/notices.service.js";

export interface NoticePublishResult {
  readonly ran: boolean;
  readonly published: number;
}

/**
 * Scheduled notice publishing (P12-02, TRD §3.5 background work). Every few
 * minutes each school's due `scheduled` notices become `published`. The job is
 * idempotent (a second run matches 0 rows) and runs per school so the forced
 * RLS tenant policy applies to every statement.
 */
@Injectable()
export class NoticePublishService {
  private readonly logger = new Logger(NoticePublishService.name);

  constructor(
    @Inject(NoticesService) private readonly notices: NoticesService,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES, { name: "notice-publish" })
  async handleCron(): Promise<void> {
    try {
      const result = await this.runOnce();
      if (result.ran && result.published > 0) {
        this.logger.log(
          `notice_publish: published ${result.published} notice(s)`,
        );
      }
    } catch (error) {
      const reason = error instanceof Error ? error.name : "unknown";
      this.logger.error(`notice_publish failed (${reason})`);
    }
  }

  async runOnce(): Promise<NoticePublishResult> {
    const published = await this.notices.publishDueNotices(new Date());
    return { ran: true, published };
  }
}
