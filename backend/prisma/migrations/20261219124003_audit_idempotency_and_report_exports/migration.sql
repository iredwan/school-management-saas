-- CreateEnum
CREATE TYPE "export_status" AS ENUM ('processing', 'ready', 'failed', 'expired');

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID,
    "actor_user_id" UUID,
    "actor_role" TEXT,
    "action" TEXT NOT NULL,
    "target_type" TEXT,
    "target_id" UUID,
    "summary" JSONB NOT NULL DEFAULT '{}',
    "ip" INET,
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "endpoint" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "request_hash" BYTEA NOT NULL,
    "status_code" INTEGER,
    "response_body" JSONB,
    "locked_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_exports" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "requested_by" UUID NOT NULL,
    "report_type" TEXT NOT NULL,
    "filters" JSONB NOT NULL,
    "format" TEXT NOT NULL DEFAULT 'csv',
    "status" "export_status" NOT NULL DEFAULT 'processing',
    "row_count" INTEGER,
    "file_id" UUID,
    "completed_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audit_logs_school_id_created_at_id_idx" ON "audit_logs"("school_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_school_id_action_created_at_idx" ON "audit_logs"("school_id", "action", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_school_id_actor_user_id_created_at_idx" ON "audit_logs"("school_id", "actor_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_school_id_target_type_target_id_idx" ON "audit_logs"("school_id", "target_type", "target_id");

-- CreateIndex
CREATE INDEX "idempotency_keys_expires_at_idx" ON "idempotency_keys"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_keys_school_id_user_id_endpoint_key_key" ON "idempotency_keys"("school_id", "user_id", "endpoint", "key");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_keys_school_id_id_key" ON "idempotency_keys"("school_id", "id");

-- CreateIndex
CREATE INDEX "report_exports_school_id_created_at_id_idx" ON "report_exports"("school_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "report_exports_school_id_id_key" ON "report_exports"("school_id", "id");

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Custom SQL (05_Schema.md §1, §3.10, §5) — not expressible in Prisma: CHECK
-- constraints, updated_at triggers, the audit_logs immutability trigger and
-- the append-only REVOKE from sms_app (deferred from P1-05).
-- ---------------------------------------------------------------------------

-- audit_logs: action is a dotted lower-case path (e.g. payment.verify);
-- summary is a JSON object (field names/IDs only — never secrets or raw PII).
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_action_format_check" CHECK ("action" ~ '^[a-z0-9_]+(\.[a-z0-9_]+)+$');
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_summary_object_check" CHECK (jsonb_typeof("summary") = 'object');

-- audit_logs is append-only: UPDATE/DELETE raise for every role, including the
-- owner (05_Schema.md §5).
CREATE TRIGGER audit_logs_deny_mutation BEFORE UPDATE OR DELETE ON "audit_logs" FOR EACH ROW EXECUTE FUNCTION app.deny_mutation();

-- The runtime role may read and append audit rows but never change or truncate
-- them (05_Schema.md §1); default privileges granted UPDATE/DELETE on create.
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_logs" FROM sms_app;

-- updated_at triggers (05_Schema.md §5); audit_logs intentionally has none.
CREATE TRIGGER idempotency_keys_set_updated_at BEFORE UPDATE ON "idempotency_keys" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER report_exports_set_updated_at BEFORE UPDATE ON "report_exports" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
