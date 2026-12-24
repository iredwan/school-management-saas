"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  NoticeFeedSchema,
  NoticeListSchema,
  NoticeReadResultSchema,
  NoticeSchema,
  type CreateNoticeInput,
  type Notice,
  type NoticeFeed,
  type NoticeFeedQuery,
  type NoticeList,
  type NoticeListQuery,
  type NoticeReadResult,
  type PublishNoticeInput,
  type UpdateNoticeInput,
} from "@sms/contracts/notices";
import { apiRequest } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";

function queryString(query: object): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value));
    }
  }
  const encoded = params.toString();
  return encoded === "" ? "" : `?${encoded}`;
}

export function fetchNoticeFeed(
  query: Partial<NoticeFeedQuery> = {},
): Promise<NoticeFeed> {
  return apiRequest<NoticeFeed>(
    `/notices/feed${queryString({ limit: 20, ...query })}`,
    { schema: NoticeFeedSchema },
  );
}

/** Audience-authorised infinite feed (20 per batch, cursor from the server). */
export function useNoticeFeed() {
  return useInfiniteQuery<NoticeFeed, Error>({
    queryKey: queryKeys.noticeFeed,
    queryFn: ({ pageParam }) =>
      fetchNoticeFeed(
        typeof pageParam === "string" ? { cursor: pageParam } : {},
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function listNotices(
  query: Partial<NoticeListQuery> = {},
): Promise<NoticeList> {
  return apiRequest<NoticeList>(`/notices${queryString(query)}`, {
    schema: NoticeListSchema,
  });
}

export function useNotices(query: Partial<NoticeListQuery> = {}) {
  return useQuery<NoticeList>({
    queryKey: queryKeys.notices(query),
    queryFn: () => listNotices(query),
    staleTime: 30_000,
  });
}

export function getNotice(id: string): Promise<Notice> {
  return apiRequest<Notice>(`/notices/${encodeURIComponent(id)}`, {
    schema: NoticeSchema,
  });
}

export function useNotice(id: string) {
  return useQuery<Notice>({
    queryKey: queryKeys.notice(id),
    queryFn: () => getNotice(id),
    staleTime: 30_000,
  });
}

export function createNotice(input: CreateNoticeInput): Promise<Notice> {
  return apiRequest<Notice>("/notices", {
    method: "POST",
    body: input,
    schema: NoticeSchema,
  });
}

export function updateNotice(
  id: string,
  input: UpdateNoticeInput,
): Promise<Notice> {
  return apiRequest<Notice>(`/notices/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: input,
    schema: NoticeSchema,
  });
}

export function publishNotice(
  id: string,
  input: PublishNoticeInput,
): Promise<Notice> {
  return apiRequest<Notice>(`/notices/${encodeURIComponent(id)}/publish`, {
    method: "POST",
    body: input,
    schema: NoticeSchema,
  });
}

export function archiveNotice(id: string): Promise<Notice> {
  return apiRequest<Notice>(`/notices/${encodeURIComponent(id)}/archive`, {
    method: "POST",
    body: {},
    schema: NoticeSchema,
  });
}

export function deleteNotice(id: string): Promise<Notice> {
  return apiRequest<Notice>(`/notices/${encodeURIComponent(id)}`, {
    method: "DELETE",
    schema: NoticeSchema,
  });
}

export function markNoticeRead(id: string): Promise<NoticeReadResult> {
  return apiRequest<NoticeReadResult>(
    `/notices/${encodeURIComponent(id)}/read`,
    { method: "POST", body: {}, schema: NoticeReadResultSchema },
  );
}

export function useNoticeInvalidation(): () => void {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: ["notices"] });
  };
}

export function useMarkNoticeRead() {
  const client = useQueryClient();
  return useMutation<NoticeReadResult, Error, string>({
    mutationFn: (id) => markNoticeRead(id),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["notices"] });
    },
  });
}

export function useDeleteNotice() {
  const client = useQueryClient();
  return useMutation<Notice, Error, string>({
    mutationFn: (id) => deleteNotice(id),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["notices"] });
    },
  });
}
