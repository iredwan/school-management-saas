-- CreateEnum
CREATE TYPE "file_status" AS ENUM ('pending', 'processing', 'ready', 'rejected', 'quarantined');

-- CreateEnum
CREATE TYPE "file_kind" AS ENUM ('profile_photo', 'admission_document', 'teacher_document', 'notice_attachment', 'result_attachment', 'other');

-- CreateTable
CREATE TABLE "file_assets" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "original_name" TEXT,
    "mime_type" TEXT NOT NULL,
    "bytes" BIGINT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "checksum_sha256" BYTEA NOT NULL,
    "kind" "file_kind" NOT NULL,
    "linked_entity_type" TEXT,
    "linked_entity_id" UUID,
    "status" "file_status" NOT NULL DEFAULT 'pending',
    "uploaded_by" UUID NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),
    "purge_after" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "file_asset_variants" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "bytes" BIGINT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_asset_variants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "file_assets_storage_key_key" ON "file_assets"("storage_key");

-- CreateIndex
CREATE INDEX "file_assets_school_id_checksum_sha256_idx" ON "file_assets"("school_id", "checksum_sha256");

-- CreateIndex
CREATE INDEX "file_assets_school_id_created_at_idx" ON "file_assets"("school_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "file_assets_school_id_id_key" ON "file_assets"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "file_asset_variants_storage_key_key" ON "file_asset_variants"("storage_key");

-- CreateIndex
CREATE UNIQUE INDEX "file_asset_variants_file_id_label_key" ON "file_asset_variants"("file_id", "label");

-- CreateIndex
CREATE UNIQUE INDEX "file_asset_variants_school_id_id_key" ON "file_asset_variants"("school_id", "id");

-- AddForeignKey
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_school_id_file_id_fkey" FOREIGN KEY ("school_id", "file_id") REFERENCES "file_assets"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_assets" ADD CONSTRAINT "file_assets_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_assets" ADD CONSTRAINT "file_assets_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_asset_variants" ADD CONSTRAINT "file_asset_variants_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_asset_variants" ADD CONSTRAINT "file_asset_variants_school_id_file_id_fkey" FOREIGN KEY ("school_id", "file_id") REFERENCES "file_assets"("school_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Custom SQL (05_Schema.md §0, §2.2, §3.10, §5) — not expressible in Prisma:
-- CHECK constraints, partial indexes, updated_at triggers and RLS policies.
-- ---------------------------------------------------------------------------

-- file_assets: non-empty bytes, detected MIME in the allowlist (S-10), and the
-- polymorphic link is either fully set or fully absent.
ALTER TABLE "file_assets" ADD CONSTRAINT "file_assets_bytes_positive_check" CHECK ("bytes" > 0);
ALTER TABLE "file_assets" ADD CONSTRAINT "file_assets_mime_type_allowlist_check" CHECK ("mime_type" IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf'));
ALTER TABLE "file_assets" ADD CONSTRAINT "file_assets_link_pair_check" CHECK (("linked_entity_type" IS NULL) = ("linked_entity_id" IS NULL));

-- file_asset_variants: only the three generated image labels, positive
-- dimensions and non-empty bytes.
ALTER TABLE "file_asset_variants" ADD CONSTRAINT "file_asset_variants_label_check" CHECK ("label" IN ('96', '256', '512'));
ALTER TABLE "file_asset_variants" ADD CONSTRAINT "file_asset_variants_bytes_positive_check" CHECK ("bytes" > 0);
ALTER TABLE "file_asset_variants" ADD CONSTRAINT "file_asset_variants_dimensions_positive_check" CHECK ("width" > 0 AND "height" > 0);

-- Partial indexes (05_Schema.md §3.10): live links per entity, and the
-- pending/processing orphan-cleanup scan (P6-06).
CREATE INDEX "file_assets_school_linked_idx" ON "file_assets"("school_id", "linked_entity_type", "linked_entity_id") WHERE "deleted_at" IS NULL;
CREATE INDEX "file_assets_orphan_idx" ON "file_assets"("status", "created_at") WHERE "status" IN ('pending', 'processing');

-- updated_at triggers (05_Schema.md §5).
CREATE TRIGGER file_assets_set_updated_at BEFORE UPDATE ON "file_assets" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER file_asset_variants_set_updated_at BEFORE UPDATE ON "file_asset_variants" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- Row-Level Security (05_Schema.md §2.2 standard set, P1-07 helper).
SELECT app.apply_tenant_isolation('public.file_assets');
SELECT app.apply_tenant_isolation('public.file_asset_variants');
