-- CreateTable
CREATE TABLE "schools" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "status" "school_status" NOT NULL DEFAULT 'pending',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Dhaka',
    "locale" TEXT NOT NULL DEFAULT 'bn',
    "currency" CHAR(3) NOT NULL DEFAULT 'BDT',
    "created_by" UUID NOT NULL,
    "suspended_at" TIMESTAMPTZ(6),
    "suspended_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "schools_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "school_settings" (
    "school_id" UUID NOT NULL,
    "attendance_edit_window_hours" INTEGER NOT NULL DEFAULT 24,
    "allow_payment_self_verify" BOOLEAN NOT NULL DEFAULT false,
    "student_code_format" TEXT NOT NULL DEFAULT 'YYYY-NNNN',
    "cancelled_sessions_count_in_percentage" BOOLEAN NOT NULL DEFAULT false,
    "storage_quota_bytes" BIGINT NOT NULL DEFAULT 5368709120,
    "default_grading_scale_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "school_settings_pkey" PRIMARY KEY ("school_id")
);

-- CreateTable
CREATE TABLE "school_memberships" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "role_key" NOT NULL,
    "status" "membership_status" NOT NULL DEFAULT 'active',
    "invited_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "school_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_invitations" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "role" "role_key" NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "invited_by" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "accepted_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "number_sequences" (
    "school_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT '',
    "next_value" BIGINT NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "number_sequences_pkey" PRIMARY KEY ("school_id","key","scope")
);

-- CreateIndex
CREATE UNIQUE INDEX "schools_slug_key" ON "schools"("slug");

-- CreateIndex
CREATE INDEX "schools_status_created_at_idx" ON "schools"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "school_memberships_user_id_status_idx" ON "school_memberships"("user_id", "status");

-- CreateIndex
CREATE INDEX "school_memberships_school_id_role_status_idx" ON "school_memberships"("school_id", "role", "status");

-- CreateIndex
CREATE UNIQUE INDEX "school_memberships_school_id_user_id_key" ON "school_memberships"("school_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "school_memberships_school_id_id_key" ON "school_memberships"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "user_invitations_token_hash_key" ON "user_invitations"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "user_invitations_school_id_id_key" ON "user_invitations"("school_id", "id");

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_active_school_id_fkey" FOREIGN KEY ("active_school_id") REFERENCES "schools"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schools" ADD CONSTRAINT "schools_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_memberships" ADD CONSTRAINT "school_memberships_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_memberships" ADD CONSTRAINT "school_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_memberships" ADD CONSTRAINT "school_memberships_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "number_sequences" ADD CONSTRAINT "number_sequences_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Custom SQL (05_Schema.md §0, §3.2, §5) — not expressible in Prisma: CHECK
-- constraints, the pending-invitation partial unique index, updated_at
-- triggers and app.next_number().
-- ---------------------------------------------------------------------------

-- schools: name 2–150, slug format, locale restricted (same list as users).
ALTER TABLE "schools" ADD CONSTRAINT "schools_name_length_check" CHECK (char_length("name") BETWEEN 2 AND 150);
ALTER TABLE "schools" ADD CONSTRAINT "schools_slug_format_check" CHECK ("slug" ~ '^[a-z0-9-]{3,63}$');
ALTER TABLE "schools" ADD CONSTRAINT "schools_locale_check" CHECK ("locale" IN ('bn', 'en'));

-- school_settings: attendance edit window 0..720 hours (05_Schema.md §3.2).
ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_attendance_edit_window_check" CHECK ("attendance_edit_window_hours" BETWEEN 0 AND 720);

-- user_invitations: lower-cased email; one PENDING invitation per (school, email).
ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_email_lower_check" CHECK ("email" = lower("email"));
CREATE UNIQUE INDEX "user_invitations_school_email_pending_key" ON "user_invitations"("school_id", "email") WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL;

-- updated_at triggers (05_Schema.md §5).
CREATE TRIGGER schools_set_updated_at BEFORE UPDATE ON "schools" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER school_settings_set_updated_at BEFORE UPDATE ON "school_settings" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER school_memberships_set_updated_at BEFORE UPDATE ON "school_memberships" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER user_invitations_set_updated_at BEFORE UPDATE ON "user_invitations" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER number_sequences_set_updated_at BEFORE UPDATE ON "number_sequences" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- Per-school sequential numbers (05_Schema.md §3.2): race-safe, gap-tolerant.
-- A fresh row starts at next_value = 2 so the first allocation returns 1;
-- ON CONFLICT increments and returns the previous next_value.
CREATE OR REPLACE FUNCTION app.next_number(p_school uuid, p_key text, p_scope text) RETURNS bigint LANGUAGE sql VOLATILE
AS $$
  INSERT INTO public.number_sequences AS ns (school_id, key, scope, next_value)
  VALUES (p_school, p_key, p_scope, 2)
  ON CONFLICT (school_id, key, scope)
  DO UPDATE SET next_value = ns.next_value + 1
  RETURNING ns.next_value - 1
$$;

REVOKE ALL ON FUNCTION app.next_number(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.next_number(uuid, text, text) TO sms_app;
