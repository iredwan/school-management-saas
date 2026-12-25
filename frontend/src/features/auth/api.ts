"use client";

import { useQuery } from "@tanstack/react-query";
import type {
  AuthMe,
  AuthStatus,
  ChangePasswordInput,
  ForgotPasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
  ResendVerificationInput,
  RevokeOthersResult,
  SessionList,
  VerifyEmailInput,
} from "@sms/contracts/auth";
import {
  AuthMeSchema,
  AuthStatusSchema,
  RevokeOthersResultSchema,
  SessionListSchema,
} from "@sms/contracts/auth";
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

/** Where to send the user after login / verification (AppFlow §1.1, §2). */
export function postAuthPath(me: AuthMe, next?: string | null): string {
  if (!me.user.emailVerified) return "/verify-email";
  // Platform Super Admin (P14-01/P14-02) lands on the platform console; there
  // is no school membership for it.
  if (me.user.platformRole === "super_admin") return "/platform/schools";
  if (me.support !== null) return "/app/dashboard";
  if (me.memberships.length === 0) return "/no-school";
  if (!me.activeSchoolId) return "/select-school";
  if (next && next.startsWith("/") && !next.startsWith("//")) return next;
  return "/app/dashboard";
}

export function registerRequest(input: RegisterInput): Promise<AuthStatus> {
  return apiRequest<AuthStatus>("/auth/register", {
    method: "POST",
    body: input,
    schema: AuthStatusSchema,
  });
}

export function loginRequest(input: LoginInput): Promise<AuthMe> {
  return apiRequest<AuthMe>("/auth/login", {
    method: "POST",
    body: input,
    schema: AuthMeSchema,
  });
}

export function verifyEmailRequest(input: VerifyEmailInput): Promise<AuthMe> {
  return apiRequest<AuthMe>("/auth/verify-email", {
    method: "POST",
    body: input,
    schema: AuthMeSchema,
  });
}

export function resendVerificationRequest(
  input: ResendVerificationInput,
): Promise<AuthStatus> {
  return apiRequest<AuthStatus>("/auth/resend-verification", {
    method: "POST",
    body: input,
    schema: AuthStatusSchema,
  });
}

export function forgotPasswordRequest(
  input: ForgotPasswordInput,
): Promise<AuthStatus> {
  return apiRequest<AuthStatus>("/auth/forgot-password", {
    method: "POST",
    body: input,
    schema: AuthStatusSchema,
  });
}

export function resetPasswordRequest(
  input: ResetPasswordInput,
): Promise<AuthStatus> {
  return apiRequest<AuthStatus>("/auth/reset-password", {
    method: "POST",
    body: input,
    schema: AuthStatusSchema,
  });
}

export function logoutRequest(): Promise<AuthStatus> {
  return apiRequest<AuthStatus>("/auth/logout", {
    method: "POST",
    schema: AuthStatusSchema,
  });
}

export function changePasswordRequest(
  input: ChangePasswordInput,
): Promise<void> {
  return apiRequest<void>("/auth/password", { method: "POST", body: input });
}

export function listSessions(): Promise<SessionList> {
  return apiRequest<SessionList>("/auth/sessions", {
    schema: SessionListSchema,
  });
}

export function revokeSessionRequest(sessionId: string): Promise<void> {
  return apiRequest<void>(`/auth/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  });
}

export function revokeOtherSessionsRequest(): Promise<RevokeOthersResult> {
  return apiRequest<RevokeOthersResult>("/auth/sessions", {
    method: "DELETE",
    schema: RevokeOthersResultSchema,
  });
}
