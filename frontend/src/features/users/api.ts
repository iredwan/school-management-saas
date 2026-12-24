"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  InvitationCreatedSchema,
  InvitationListSchema,
  InvitationPreviewSchema,
  UserListItemSchema,
  UserListSchema,
  type AcceptInvitationInput,
  type ChangeRoleInput,
  type CreateInvitationInput,
  type InvitationCreated,
  type InvitationList,
  type InvitationPreview,
  type UserListItem,
  type UserList,
  type UserListQuery,
} from "@sms/contracts/users";
import { AuthMeSchema, type AuthMe } from "@sms/contracts/auth";
import { apiRequest } from "@/lib/api/client";
import { queryKeys } from "@/lib/query-keys";

export function buildUsersQueryString(query: Partial<UserListQuery>): string {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set("page", String(query.page));
  if (query.pageSize !== undefined)
    params.set("pageSize", String(query.pageSize));
  if (query.search) params.set("search", query.search);
  if (query.sortBy) params.set("sortBy", query.sortBy);
  if (query.sortOrder) params.set("sortOrder", query.sortOrder);
  if (query.role) params.set("role", query.role);
  if (query.status) params.set("status", query.status);
  const encoded = params.toString();
  return encoded === "" ? "" : `?${encoded}`;
}

export function listUsers(query: Partial<UserListQuery>): Promise<UserList> {
  return apiRequest<UserList>(`/users${buildUsersQueryString(query)}`, {
    schema: UserListSchema,
  });
}

export function useUsers(query: Partial<UserListQuery>) {
  return useQuery<UserList>({
    queryKey: queryKeys.users(query),
    queryFn: () => listUsers(query),
    staleTime: 30_000,
  });
}

export function listInvitations(): Promise<InvitationList> {
  return apiRequest<InvitationList>("/invitations", {
    schema: InvitationListSchema,
  });
}

export function useInvitations() {
  return useQuery<InvitationList>({
    queryKey: queryKeys.invitations,
    queryFn: listInvitations,
    staleTime: 30_000,
  });
}

export function createInvitation(
  input: CreateInvitationInput,
): Promise<InvitationCreated> {
  return apiRequest<InvitationCreated>("/invitations", {
    method: "POST",
    body: input,
    schema: InvitationCreatedSchema,
  });
}

export function resendInvitation(id: string): Promise<InvitationCreated> {
  return apiRequest<InvitationCreated>(
    `/invitations/${encodeURIComponent(id)}/resend`,
    { method: "POST", schema: InvitationCreatedSchema },
  );
}

export function revokeInvitation(id: string): Promise<void> {
  return apiRequest<void>(`/invitations/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function changeRole(
  membershipId: string,
  input: ChangeRoleInput,
): Promise<UserListItem> {
  return apiRequest<UserListItem>(
    `/users/${encodeURIComponent(membershipId)}/role`,
    { method: "PATCH", body: input, schema: UserListItemSchema },
  );
}

export function suspendMember(membershipId: string): Promise<UserListItem> {
  return apiRequest<UserListItem>(
    `/users/${encodeURIComponent(membershipId)}/suspend`,
    { method: "POST", schema: UserListItemSchema },
  );
}

export function reactivateMember(membershipId: string): Promise<UserListItem> {
  return apiRequest<UserListItem>(
    `/users/${encodeURIComponent(membershipId)}/reactivate`,
    { method: "POST", schema: UserListItemSchema },
  );
}

export function removeMember(membershipId: string): Promise<UserListItem> {
  return apiRequest<UserListItem>(
    `/users/${encodeURIComponent(membershipId)}`,
    { method: "DELETE", schema: UserListItemSchema },
  );
}

export function previewInvitation(token: string): Promise<InvitationPreview> {
  return apiRequest<InvitationPreview>(
    `/invitations/preview?token=${encodeURIComponent(token)}`,
    { schema: InvitationPreviewSchema },
  );
}

export function acceptInvitation(
  input: AcceptInvitationInput,
): Promise<AuthMe> {
  return apiRequest<AuthMe>("/invitations/accept", {
    method: "POST",
    body: input,
    schema: AuthMeSchema,
  });
}

export function useUsersInvalidation() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ["users"] });
    void queryClient.invalidateQueries({ queryKey: queryKeys.invitations });
  };
}
