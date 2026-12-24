import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module.js";
import { PromotionsController } from "./promotions.controller.js";
import { PromotionsRepository } from "./promotions.repository.js";
import { PromotionsService } from "./promotions.service.js";

/**
 * Promotion module (P8-07): preview + single-transaction, idempotent year-end
 * promotion with preserved enrollment history (05_Schema §3.5).
 */
@Module({
  imports: [DatabaseModule],
  controllers: [PromotionsController],
  providers: [PromotionsRepository, PromotionsService],
  exports: [PromotionsService],
})
export class PromotionsModule {}
