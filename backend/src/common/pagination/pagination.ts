import type { PageMeta, Paginated, PageSize, SortOrder } from "@sms/contracts";

/** Total pages; zero items → zero pages (Business Spec §8.2 example). */
export function totalPagesFor(totalItems: number, pageSize: number): number {
  return totalItems === 0 ? 0 : Math.ceil(totalItems / pageSize);
}

export function buildPageMeta(
  totalItems: number,
  page: number,
  pageSize: number,
): PageMeta {
  return {
    page,
    pageSize,
    totalItems,
    totalPages: totalPagesFor(totalItems, pageSize),
  };
}

export function buildPageResult<T>(
  items: T[],
  totalItems: number,
  query: { readonly page: number; readonly pageSize: number },
): Paginated<T> {
  return {
    items,
    ...buildPageMeta(totalItems, query.page, query.pageSize),
  };
}

export function paginationArgs(query: {
  readonly page: number;
  readonly pageSize: number;
}): { skip: number; take: number } {
  return {
    skip: (query.page - 1) * query.pageSize,
    take: query.pageSize,
  };
}

/**
 * Escapes LIKE/ILIKE wildcards so user input is matched literally
 * (`\` is PostgreSQL's default LIKE escape character). Use the result inside
 * a parameterised pattern like `%${escapeLike(search)}%` with
 * `ILIKE $n` — never string-concatenated into SQL text.
 */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export function containsPattern(search: string): string {
  return `%${escapeLike(search)}%`;
}

/**
 * Builds a Prisma `orderBy` array: the requested (or default) field plus the
 * stable `id` tiebreaker (TRD §3.5). `sortBy` must already be validated
 * against the endpoint allow-list by `PageQuerySchema`.
 */
export function buildOrderBy<T extends string>(
  sortBy: T | undefined,
  sortOrder: SortOrder,
  defaultSortBy: T,
): Array<Record<string, SortOrder>> {
  const field = sortBy ?? defaultSortBy;
  return [{ [field]: sortOrder }, { id: sortOrder }];
}

/** Normalises a validated page query for repository use. */
export interface NormalizedPageQuery<TSort extends string = string> {
  readonly page: number;
  readonly pageSize: PageSize;
  readonly search?: string;
  readonly sortBy?: TSort;
  readonly sortOrder: SortOrder;
}
