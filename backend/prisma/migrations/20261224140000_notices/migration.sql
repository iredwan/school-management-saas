-- CreateEnum
CREATE TYPE "notice_status" AS ENUM ('draft', 'scheduled', 'published', 'archived');

-- CreateEnum
CREATE TYPE "notice_audience_type" AS ENUM ('all', 'roles', 'classes');









-- CreateTable
CREATE TABLE "notices" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" "notice_status" NOT NULL DEFAULT 'draft',
    "audience_type" "notice_audience_type" NOT NULL DEFAULT 'all',
    "publish_at" TIMESTAMPTZ(6),
    "published_at" TIMESTAMPTZ(6),
    "published_by" UUID,
    "expires_at" TIMESTAMPTZ(6),
    "is_pinned" BOOLEAN NOT NULL DEFAULT false,
    "created_by" UUID NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notice_audience" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "notice_id" UUID NOT NULL,
    "role" "role_key",
    "class_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notice_audience_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notice_reads" (
    "school_id" UUID NOT NULL,
    "notice_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "read_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notice_reads_pkey" PRIMARY KEY ("notice_id","user_id")
);

-- CreateIndex
CREATE INDEX "notices_school_id_status_created_at_idx" ON "notices"("school_id", "status", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "notices_school_id_id_key" ON "notices"("school_id", "id");

-- CreateIndex
CREATE INDEX "notice_audience_school_id_notice_id_idx" ON "notice_audience"("school_id", "notice_id");

-- CreateIndex
CREATE INDEX "notice_audience_school_id_class_id_idx" ON "notice_audience"("school_id", "class_id");

-- CreateIndex
CREATE UNIQUE INDEX "notice_audience_school_id_id_key" ON "notice_audience"("school_id", "id");

-- CreateIndex
CREATE INDEX "notice_reads_school_id_user_id_idx" ON "notice_reads"("school_id", "user_id");

-- AddForeignKey
ALTER TABLE "notices" ADD CONSTRAINT "notices_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notices" ADD CONSTRAINT "notices_published_by_fkey" FOREIGN KEY ("published_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notices" ADD CONSTRAINT "notices_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notice_audience" ADD CONSTRAINT "notice_audience_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notice_audience" ADD CONSTRAINT "notice_audience_school_id_notice_id_fkey" FOREIGN KEY ("school_id", "notice_id") REFERENCES "notices"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notice_audience" ADD CONSTRAINT "notice_audience_school_id_class_id_fkey" FOREIGN KEY ("school_id", "class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notice_reads" ADD CONSTRAINT "notice_reads_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notice_reads" ADD CONSTRAINT "notice_reads_school_id_notice_id_fkey" FOREIGN KEY ("school_id", "notice_id") REFERENCES "notices"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notice_reads" ADD CONSTRAINT "notice_reads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- P12-01 custom objects (05_Schema.md 3.9, 5): CHECKs, the feed partial index,
-- updated_at triggers and RLS for the three communication tables.

-- CHECK constraints
ALTER TABLE "notices"
  ADD CONSTRAINT "notices_title_length_check" CHECK (char_length("title") BETWEEN 1 AND 200),
  ADD CONSTRAINT "notices_body_not_blank_check" CHECK (char_length(btrim("body")) > 0);

ALTER TABLE "notice_audience"
  ADD CONSTRAINT "notice_audience_exactly_one_target_check"
  CHECK (("role" IS NOT NULL) <> ("class_id" IS NOT NULL));

-- Feed index: (school_id, published_at DESC, id DESC) WHERE status = published AND deleted_at IS NULL
CREATE INDEX "notices_feed_idx" ON "notices"("school_id", "published_at" DESC, "id" DESC)
  WHERE "status" = 'published' AND "deleted_at" IS NULL;

-- updated_at triggers
CREATE TRIGGER "notices_set_updated_at" BEFORE UPDATE ON "notices"
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER "notice_audience_set_updated_at" BEFORE UPDATE ON "notice_audience"
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- Row-Level Security: standard tenant_isolation + platform_read (05_Schema 2.2)
SELECT app.apply_tenant_isolation('public.notices');
SELECT app.apply_tenant_isolation('public.notice_audience');
SELECT app.apply_tenant_isolation('public.notice_reads');
