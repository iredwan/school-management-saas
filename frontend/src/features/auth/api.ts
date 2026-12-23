"use client";

import { useQuery } from "@tanstack/react-query";
import type { AuthMe } from "@sms/contracts/auth";
import { AuthMeSchema } from "@sms/contracts/auth";
import { apiRequest } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";

export function fetchMe(): Promise<AuthMe> {
  return apiRequest<AuthMe>("/auth/me", { schema: AuthMeSchema });
}

/** Authoritative session check (AppFlow §1.1), cached 60 s. */
export function useMe() {
  return useQuery<AuthMe>({
    queryKey: queryKeys.me,
    queryFn: fetchMe,
    staleTime: 60_000,
    retry: 1,
  });
}
