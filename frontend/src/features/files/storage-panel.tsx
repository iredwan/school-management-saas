"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import type { FileAsset } from "@sms/contracts/files";
import { FileDropzone, formatBytes } from "@/components/ui/file-dropzone";
import { deleteFile } from "./api";

/**
 * Storage usage tab (AppFlow §5.11): the school's quota plus the P6-07
 * FileDropzone for uploading documents to the private storage.
 */
export function StoragePanel({ quotaBytes }: { quotaBytes: string }) {
  const t = useTranslations();
  const [lastUploaded, setLastUploaded] = React.useState<FileAsset | null>(
    null,
  );
  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold text-text">
          {t("pages.storage.title")}
        </h2>
        <p className="text-sm text-text-muted">
          {t("pages.storage.description")}
        </p>
        <p className="mt-1 text-sm text-text-muted">
          {t("pages.storage.quota", {
            quota: formatBytes(Number(quotaBytes)),
          })}
        </p>
        {lastUploaded !== null ? (
          <p className="mt-1 text-xs text-text-subtle">
            {lastUploaded.originalName ?? lastUploaded.id}
          </p>
        ) : null}
      </div>
      <FileDropzone
        kind="other"
        onReady={(asset) => setLastUploaded(asset)}
        onRemove={async (asset) => {
          await deleteFile(asset.id);
          setLastUploaded(null);
        }}
      />
    </section>
  );
}
