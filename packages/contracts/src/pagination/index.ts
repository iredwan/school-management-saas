import { z } from "zod";

/** Allowed page sizes (TRD §3.5). */
export const PAGE_SIZES = [10, 25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

export const DEFAULT_PAGE_SIZE: PageSize = 25;
export const MIN_SEARCH_LENGTH = 2;
export const MAX_SEARCH_LENGTH = 100;

export const SORT_ORDERS = ["asc", "desc"] as const;
export type SortOrder = (typeof SORT_ORDERS)[number];

export const PageMetaSchema = z.strictObject({
  page: z.number().int().min(1),
  pageSize: z.number().int(),
  totalItems: z.number().int().min(0),
  totalPages: z.number().int().min(0),
});
export type PageMeta = z.infer<typeof PageMetaSchema>;

/** List payload: `{ items, page, pageSize, totalItems, totalPages }`. */
export function paginatedSchema<T extends z.ZodType>(item: T) {
  return z.strictObject({
    items: z.array(item),
    page: z.number().int().min(1),
    pageSize: z.number().int(),
    totalItems: z.number().int().min(0),
    totalPages: z.number().int().min(0),
  });
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

const emptyToUndefined = (value: unknown): unknown =>
  value === undefined || value === "" ? undefined : value;

const pageSizeSchema = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() !== "" ? Number(value) : value,
  z.union([
    z.literal(PAGE_SIZES[0]),
    z.literal(PAGE_SIZES[1]),
    z.literal(PAGE_SIZES[2]),
    z.literal(PAGE_SIZES[3]),
  ]),
);

/** Shared page/pageSize/search/sortOrder query fields (OpenAPI component). */
export const PageQueryBaseSchema = z.strictObject({
  page: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(100_000).default(1),
  ),
  pageSize: z.preprocess(
    emptyToUndefined,
    pageSizeSchema.default(DEFAULT_PAGE_SIZE),
  ),
  search: z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().trim().min(MIN_SEARCH_LENGTH).max(MAX_SEARCH_LENGTH).optional(),
  ),
  sortOrder: z.enum(SORT_ORDERS).default("asc"),
});

/** Generic list payload component (`items` is specialised per endpoint). */
export const PaginatedResponseSchema = z.strictObject({
  items: z.array(z.unknown()),
  ...PageMetaSchema.shape,
});

/**
 * List query schema factory (TRD §3.5, P2-05): `page`, `pageSize` ∈
 * {10,25,50,100}, `search` (2–100 chars, trimmed), `sortBy` limited to the
 * endpoint's allow-list and `sortOrder` asc|desc. Strict — unknown query
 * parameters are rejected (422).
 */
export function PageQuerySchema<const T extends readonly [string, ...string[]]>(
  sortFields: T,
) {
  return PageQueryBaseSchema.extend({
    sortBy: z.enum(sortFields).optional(),
  });
}

export type PageQuery<T extends readonly string[] = readonly string[]> = {
  page: number;
  pageSize: PageSize;
  search?: string;
  sortBy?: T[number];
  sortOrder: SortOrder;
};
