"use client";

import { FileDeletedSchema, type FileDeleted } from "@sms/contracts/files";
import { apiRequest } from "@/lib/api/client";

/** Deletes (soft delete) a file asset; the API audits the action (P6-05). */
export function deleteFile(id: string): Promise<FileDeleted> {
  return apiRequest<FileDeleted>(`/files/${id}`, {
    method: "DELETE",
    schema: FileDeletedSchema,
  });
}
