-- P13-02: CSV report exports are stored as file_assets rows (report_exports.file_id
-- composite FK from P6-01). The upload allowlist stays JPEG/PNG/WebP/PDF at the
-- application layer (magic-byte detection); the DB CHECK only gains text/csv so
-- the server-generated export rows can be persisted. User uploads still cannot
-- produce text/csv (file-type never detects it and the app allowlist rejects it).
ALTER TABLE "file_assets" DROP CONSTRAINT "file_assets_mime_type_allowlist_check";
ALTER TABLE "file_assets" ADD CONSTRAINT "file_assets_mime_type_allowlist_check"
  CHECK ("mime_type" IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/csv'));
