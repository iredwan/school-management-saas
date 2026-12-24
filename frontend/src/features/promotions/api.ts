"use client";

import {
  PromotionExecuteResultSchema,
  PromotionPreviewSchema,
  type PromotionExecuteResult,
  type PromotionPreview,
  type PromotionRequestInput,
} from "@sms/contracts/promotions";
import { apiRequest } from "@/lib/api/client";

export function previewPromotion(
  input: PromotionRequestInput,
): Promise<PromotionPreview> {
  return apiRequest<PromotionPreview>("/promotions/preview", {
    method: "POST",
    body: input,
    schema: PromotionPreviewSchema,
  });
}

/**
 * Execute sends an Idempotency-Key (WF-02) so a retry or a double click
 * replays the stored result instead of promoting twice.
 */
export function executePromotion(
  input: PromotionRequestInput,
  idempotencyKey: string,
): Promise<PromotionExecuteResult> {
  return apiRequest<PromotionExecuteResult>("/promotions/execute", {
    method: "POST",
    body: input,
    idempotencyKey,
    schema: PromotionExecuteResultSchema,
  });
}
