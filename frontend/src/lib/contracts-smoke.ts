import { PAGE_SIZES, type PageSize } from "@sms/contracts";

export const DEFAULT_PAGE_SIZE: PageSize = 25;

export function isConfiguredPageSize(size: number): boolean {
  return (PAGE_SIZES as readonly number[]).includes(size);
}
