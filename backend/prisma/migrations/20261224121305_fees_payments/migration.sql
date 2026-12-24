-- CreateEnum
CREATE TYPE "fee_frequency" AS ENUM ('one_time', 'monthly', 'term', 'annual');

-- CreateEnum
CREATE TYPE "invoice_status" AS ENUM ('open', 'partially_paid', 'paid', 'void');

-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('cash', 'bank', 'mobile');

-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('recorded', 'verified', 'rejected', 'voided');

-- CreateTable
CREATE TABLE "fee_types" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fee_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_structures" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "class_id" UUID,
    "fee_type_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "frequency" "fee_frequency" NOT NULL,
    "due_day" SMALLINT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fee_structures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_invoices" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "invoice_no" TEXT NOT NULL,
    "student_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "fee_type_id" UUID NOT NULL,
    "fee_structure_id" UUID,
    "description" TEXT,
    "amount_due" DECIMAL(12,2) NOT NULL,
    "discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "waiver_reason" TEXT,
    "due_date" DATE NOT NULL,
    "status" "invoice_status" NOT NULL DEFAULT 'open',
    "voided_at" TIMESTAMPTZ(6),
    "voided_by" UUID,
    "void_reason" TEXT,
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "receipt_no" TEXT NOT NULL,
    "student_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" "payment_method" NOT NULL,
    "reference" TEXT,
    "paid_on" DATE NOT NULL,
    "status" "payment_status" NOT NULL DEFAULT 'recorded',
    "recorded_by" UUID NOT NULL,
    "verified_by" UUID,
    "verified_at" TIMESTAMPTZ(6),
    "self_verify_override" BOOLEAN NOT NULL DEFAULT false,
    "rejected_reason" TEXT,
    "void_reason" TEXT,
    "voided_by" UUID,
    "voided_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocations" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "created_by" UUID NOT NULL,
    "reversed_at" TIMESTAMPTZ(6),
    "reversed_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fee_types_school_id_code_key" ON "fee_types"("school_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "fee_types_school_id_id_key" ON "fee_types"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_structures_school_id_id_key" ON "fee_structures"("school_id", "id");

-- CreateIndex
CREATE INDEX "student_invoices_school_id_student_id_status_idx" ON "student_invoices"("school_id", "student_id", "status");

-- CreateIndex
CREATE INDEX "student_invoices_school_id_due_date_status_idx" ON "student_invoices"("school_id", "due_date", "status");

-- CreateIndex
CREATE INDEX "student_invoices_school_id_academic_year_id_fee_type_id_idx" ON "student_invoices"("school_id", "academic_year_id", "fee_type_id");

-- CreateIndex
CREATE INDEX "student_invoices_school_id_created_at_id_idx" ON "student_invoices"("school_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "student_invoices_school_id_invoice_no_key" ON "student_invoices"("school_id", "invoice_no");

-- CreateIndex
CREATE UNIQUE INDEX "student_invoices_school_id_id_key" ON "student_invoices"("school_id", "id");

-- CreateIndex
CREATE INDEX "payments_school_id_status_paid_on_idx" ON "payments"("school_id", "status", "paid_on" DESC);

-- CreateIndex
CREATE INDEX "payments_school_id_student_id_paid_on_idx" ON "payments"("school_id", "student_id", "paid_on" DESC);

-- CreateIndex
CREATE INDEX "payments_school_id_created_at_id_idx" ON "payments"("school_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "payments_school_id_receipt_no_key" ON "payments"("school_id", "receipt_no");

-- CreateIndex
CREATE UNIQUE INDEX "payments_school_id_id_key" ON "payments"("school_id", "id");

-- CreateIndex
CREATE INDEX "payment_allocations_school_id_payment_id_idx" ON "payment_allocations"("school_id", "payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_allocations_school_id_id_key" ON "payment_allocations"("school_id", "id");

-- AddForeignKey
ALTER TABLE "fee_types" ADD CONSTRAINT "fee_types_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_school_id_academic_year_id_fkey" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_school_id_class_id_fkey" FOREIGN KEY ("school_id", "class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_school_id_fee_type_id_fkey" FOREIGN KEY ("school_id", "fee_type_id") REFERENCES "fee_types"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_invoices" ADD CONSTRAINT "student_invoices_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_invoices" ADD CONSTRAINT "student_invoices_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_invoices" ADD CONSTRAINT "student_invoices_school_id_enrollment_id_fkey" FOREIGN KEY ("school_id", "enrollment_id") REFERENCES "student_enrollments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_invoices" ADD CONSTRAINT "student_invoices_school_id_academic_year_id_fkey" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_invoices" ADD CONSTRAINT "student_invoices_school_id_fee_type_id_fkey" FOREIGN KEY ("school_id", "fee_type_id") REFERENCES "fee_types"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_invoices" ADD CONSTRAINT "student_invoices_school_id_fee_structure_id_fkey" FOREIGN KEY ("school_id", "fee_structure_id") REFERENCES "fee_structures"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_invoices" ADD CONSTRAINT "student_invoices_voided_by_fkey" FOREIGN KEY ("voided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_invoices" ADD CONSTRAINT "student_invoices_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_verified_by_fkey" FOREIGN KEY ("verified_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_voided_by_fkey" FOREIGN KEY ("voided_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_school_id_payment_id_fkey" FOREIGN KEY ("school_id", "payment_id") REFERENCES "payments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_school_id_invoice_id_fkey" FOREIGN KEY ("school_id", "invoice_id") REFERENCES "student_invoices"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_reversed_by_fkey" FOREIGN KEY ("reversed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- P10-01 custom objects (05_Schema.md §3.7, §4): CHECKs, partial uniques,
-- NULLS NOT DISTINCT structure slot, triggers, RLS, views and finance REVOKEs.
-- ---------------------------------------------------------------------------

-- CHECK constraints
ALTER TABLE "fee_structures"
  ADD CONSTRAINT "fee_structures_amount_check" CHECK ("amount" >= 0),
  ADD CONSTRAINT "fee_structures_due_day_check" CHECK ("due_day" IS NULL OR ("due_day" >= 1 AND "due_day" <= 28));

ALTER TABLE "student_invoices"
  ADD CONSTRAINT "student_invoices_amount_due_check" CHECK ("amount_due" >= 0),
  ADD CONSTRAINT "student_invoices_discount_check" CHECK ("discount" >= 0 AND "discount" <= "amount_due"),
  ADD CONSTRAINT "student_invoices_waiver_reason_check" CHECK ("discount" <= 0 OR ("waiver_reason" IS NOT NULL AND length("waiver_reason") > 0)),
  ADD CONSTRAINT "student_invoices_void_reason_check" CHECK ("status" <> 'void' OR ("void_reason" IS NOT NULL AND length("void_reason") > 0));

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_amount_check" CHECK ("amount" > 0),
  ADD CONSTRAINT "payments_verifier_check" CHECK ("verified_by" IS NULL OR "verified_by" <> "recorded_by" OR "self_verify_override"),
  ADD CONSTRAINT "payments_verified_fields_check" CHECK ("status" <> 'verified' OR ("verified_by" IS NOT NULL AND "verified_at" IS NOT NULL)),
  ADD CONSTRAINT "payments_rejected_reason_check" CHECK ("status" <> 'rejected' OR ("rejected_reason" IS NOT NULL AND length("rejected_reason") > 0)),
  ADD CONSTRAINT "payments_void_reason_check" CHECK ("status" <> 'voided' OR ("void_reason" IS NOT NULL AND length("void_reason") > 0));

ALTER TABLE "payment_allocations"
  ADD CONSTRAINT "payment_allocations_amount_check" CHECK ("amount" > 0);

-- Fee structure unique slot (NULL class = all classes)
CREATE UNIQUE INDEX "fee_structures_unique_scope_key"
  ON "fee_structures" ("school_id", "academic_year_id", "class_id", "fee_type_id", "frequency") NULLS NOT DISTINCT;

-- Generation idempotency: no duplicate generated invoices for one enrollment/structure/due date
CREATE UNIQUE INDEX "student_invoices_generated_unique_key"
  ON "student_invoices" ("school_id", "enrollment_id", "fee_structure_id", "due_date")
  WHERE "fee_structure_id" IS NOT NULL;

-- Active allocations per payment+invoice, plus indexes
CREATE UNIQUE INDEX "payment_allocations_active_unique_key"
  ON "payment_allocations" ("school_id", "payment_id", "invoice_id")
  WHERE "reversed_at" IS NULL;
CREATE INDEX "payment_allocations_invoice_active_idx"
  ON "payment_allocations" ("school_id", "invoice_id")
  WHERE "reversed_at" IS NULL;
CREATE INDEX "payments_reference_idx"
  ON "payments" ("school_id", "reference")
  WHERE "reference" IS NOT NULL;

-- updated_at triggers
CREATE TRIGGER "fee_types_set_updated_at" BEFORE UPDATE ON "fee_types"
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER "fee_structures_set_updated_at" BEFORE UPDATE ON "fee_structures"
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER "student_invoices_set_updated_at" BEFORE UPDATE ON "student_invoices"
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER "payments_set_updated_at" BEFORE UPDATE ON "payments"
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER "payment_allocations_set_updated_at" BEFORE UPDATE ON "payment_allocations"
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- RLS (enabled + forced, tenant_isolation + platform_read)
SELECT app.apply_tenant_isolation('public.fee_types');
SELECT app.apply_tenant_isolation('public.fee_structures');
SELECT app.apply_tenant_isolation('public.student_invoices');
SELECT app.apply_tenant_isolation('public.payments');
SELECT app.apply_tenant_isolation('public.payment_allocations');

-- Finance rows are never hard-deleted by the runtime role (05_Schema §1)
REVOKE DELETE, TRUNCATE ON "student_invoices", "payments", "payment_allocations" FROM sms_app;

-- Views (05_Schema §4) - security_invoker so RLS applies to the caller
CREATE VIEW "invoice_balances" WITH (security_invoker = true) AS
SELECT i.school_id, i.id AS invoice_id,
       i.amount_due - i.discount AS payable,
       COALESCE(SUM(a.amount) FILTER (WHERE a.reversed_at IS NULL AND p.status = 'verified'), 0) AS paid,
       (i.amount_due - i.discount)
         - COALESCE(SUM(a.amount) FILTER (WHERE a.reversed_at IS NULL AND p.status = 'verified'), 0) AS outstanding
FROM student_invoices i
LEFT JOIN payment_allocations a ON a.invoice_id = i.id AND a.school_id = i.school_id
LEFT JOIN payments p ON p.id = a.payment_id AND p.school_id = a.school_id
WHERE i.status <> 'void'
GROUP BY i.school_id, i.id, i.amount_due, i.discount;

CREATE VIEW "payment_unallocated" WITH (security_invoker = true) AS
SELECT p.school_id, p.id AS payment_id,
       p.amount - COALESCE(SUM(a.amount) FILTER (WHERE a.reversed_at IS NULL), 0) AS unallocated
FROM payments p
LEFT JOIN payment_allocations a ON a.payment_id = p.id AND a.school_id = p.school_id
GROUP BY p.school_id, p.id, p.amount;
