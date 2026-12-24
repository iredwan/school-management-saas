-- CreateTable
CREATE TABLE "students" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "student_code" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "date_of_birth" DATE,
    "gender" "gender" NOT NULL DEFAULT 'unspecified',
    "phone" TEXT,
    "address" TEXT,
    "status" "person_status" NOT NULL DEFAULT 'active',
    "admitted_on" DATE,
    "photo_file_id" UUID,
    "deleted_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "students_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "guardians" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "guardians_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_guardians" (
    "school_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "guardian_id" UUID NOT NULL,
    "relation" TEXT NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_guardians_pkey" PRIMARY KEY ("student_id","guardian_id")
);

-- CreateTable
CREATE TABLE "student_enrollments" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "section_id" UUID,
    "roll_no" INTEGER,
    "status" "enrollment_status" NOT NULL DEFAULT 'active',
    "started_on" DATE,
    "ended_on" DATE,
    "promoted_from_enrollment_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teachers" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "employee_code" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "joined_on" DATE,
    "status" "person_status" NOT NULL DEFAULT 'active',
    "user_id" UUID,
    "photo_file_id" UUID,
    "deleted_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "teachers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teacher_assignments" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "teacher_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "section_id" UUID,
    "subject_id" UUID,
    "is_class_teacher" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "teacher_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admission_applications" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "application_no" TEXT NOT NULL,
    "applicant_name" TEXT NOT NULL,
    "date_of_birth" DATE,
    "gender" "gender" NOT NULL DEFAULT 'unspecified',
    "guardian_name" TEXT NOT NULL,
    "guardian_phone" TEXT NOT NULL,
    "guardian_email" TEXT,
    "previous_school" TEXT,
    "target_academic_year_id" UUID NOT NULL,
    "target_class_id" UUID NOT NULL,
    "target_section_id" UUID,
    "status" "admission_status" NOT NULL DEFAULT 'draft',
    "submitted_at" TIMESTAMPTZ(6),
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "decision_note" TEXT,
    "student_id" UUID,
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admission_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_runs" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "from_academic_year_id" UUID NOT NULL,
    "to_academic_year_id" UUID NOT NULL,
    "from_class_id" UUID NOT NULL,
    "to_class_id" UUID NOT NULL,
    "from_section_id" UUID,
    "to_section_id" UUID,
    "status" TEXT NOT NULL,
    "idempotency_key" TEXT,
    "created_by" UUID NOT NULL,
    "executed_at" TIMESTAMPTZ(6),
    "counts" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promotion_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_run_items" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "from_enrollment_id" UUID NOT NULL,
    "to_enrollment_id" UUID,
    "outcome" "promotion_outcome" NOT NULL,
    "message" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promotion_run_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "students_school_id_status_full_name_idx" ON "students"("school_id", "status", "full_name");

-- CreateIndex
CREATE INDEX "students_school_id_admitted_on_id_idx" ON "students"("school_id", "admitted_on" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "students_school_id_student_code_key" ON "students"("school_id", "student_code");

-- CreateIndex
CREATE UNIQUE INDEX "students_school_id_id_key" ON "students"("school_id", "id");

-- CreateIndex
CREATE INDEX "guardians_school_id_phone_idx" ON "guardians"("school_id", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "guardians_school_id_id_key" ON "guardians"("school_id", "id");

-- CreateIndex
CREATE INDEX "student_guardians_school_id_guardian_id_idx" ON "student_guardians"("school_id", "guardian_id");

-- CreateIndex
CREATE INDEX "student_enrollments_school_id_academic_year_id_class_id_sec_idx" ON "student_enrollments"("school_id", "academic_year_id", "class_id", "section_id", "status");

-- CreateIndex
CREATE INDEX "student_enrollments_school_id_student_id_academic_year_id_idx" ON "student_enrollments"("school_id", "student_id", "academic_year_id");

-- CreateIndex
CREATE UNIQUE INDEX "student_enrollments_school_id_id_key" ON "student_enrollments"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "teachers_school_id_employee_code_key" ON "teachers"("school_id", "employee_code");

-- CreateIndex
CREATE UNIQUE INDEX "teachers_school_id_id_key" ON "teachers"("school_id", "id");

-- CreateIndex
CREATE INDEX "teacher_assignments_school_id_teacher_id_is_active_idx" ON "teacher_assignments"("school_id", "teacher_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "teacher_assignments_school_id_id_key" ON "teacher_assignments"("school_id", "id");

-- CreateIndex
CREATE INDEX "admission_applications_school_id_status_created_at_idx" ON "admission_applications"("school_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "admission_applications_school_id_guardian_phone_idx" ON "admission_applications"("school_id", "guardian_phone");

-- CreateIndex
CREATE UNIQUE INDEX "admission_applications_school_id_application_no_key" ON "admission_applications"("school_id", "application_no");

-- CreateIndex
CREATE UNIQUE INDEX "admission_applications_school_id_id_key" ON "admission_applications"("school_id", "id");

-- CreateIndex
CREATE INDEX "promotion_runs_school_id_created_at_idx" ON "promotion_runs"("school_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "promotion_runs_school_id_id_key" ON "promotion_runs"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "promotion_run_items_run_id_student_id_key" ON "promotion_run_items"("run_id", "student_id");

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_school_id_photo_file_id_fkey" FOREIGN KEY ("school_id", "photo_file_id") REFERENCES "file_assets"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guardians" ADD CONSTRAINT "guardians_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_school_id_guardian_id_fkey" FOREIGN KEY ("school_id", "guardian_id") REFERENCES "guardians"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_school_id_academic_year_id_fkey" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_school_id_class_id_fkey" FOREIGN KEY ("school_id", "class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_school_id_section_id_fkey" FOREIGN KEY ("school_id", "section_id") REFERENCES "sections"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_school_id_promoted_from_enrollment_id_fkey" FOREIGN KEY ("school_id", "promoted_from_enrollment_id") REFERENCES "student_enrollments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teachers" ADD CONSTRAINT "teachers_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teachers" ADD CONSTRAINT "teachers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teachers" ADD CONSTRAINT "teachers_school_id_photo_file_id_fkey" FOREIGN KEY ("school_id", "photo_file_id") REFERENCES "file_assets"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_school_id_teacher_id_fkey" FOREIGN KEY ("school_id", "teacher_id") REFERENCES "teachers"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_school_id_academic_year_id_fkey" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_school_id_class_id_fkey" FOREIGN KEY ("school_id", "class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_school_id_section_id_fkey" FOREIGN KEY ("school_id", "section_id") REFERENCES "sections"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_school_id_subject_id_fkey" FOREIGN KEY ("school_id", "subject_id") REFERENCES "subjects"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_school_id_target_academic_year_id_fkey" FOREIGN KEY ("school_id", "target_academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_school_id_target_class_id_fkey" FOREIGN KEY ("school_id", "target_class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_school_id_target_section_id_fkey" FOREIGN KEY ("school_id", "target_section_id") REFERENCES "sections"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_runs" ADD CONSTRAINT "promotion_runs_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_runs" ADD CONSTRAINT "promotion_runs_school_id_from_academic_year_id_fkey" FOREIGN KEY ("school_id", "from_academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_runs" ADD CONSTRAINT "promotion_runs_school_id_to_academic_year_id_fkey" FOREIGN KEY ("school_id", "to_academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_runs" ADD CONSTRAINT "promotion_runs_school_id_from_class_id_fkey" FOREIGN KEY ("school_id", "from_class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_runs" ADD CONSTRAINT "promotion_runs_school_id_to_class_id_fkey" FOREIGN KEY ("school_id", "to_class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_runs" ADD CONSTRAINT "promotion_runs_school_id_from_section_id_fkey" FOREIGN KEY ("school_id", "from_section_id") REFERENCES "sections"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_runs" ADD CONSTRAINT "promotion_runs_school_id_to_section_id_fkey" FOREIGN KEY ("school_id", "to_section_id") REFERENCES "sections"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_runs" ADD CONSTRAINT "promotion_runs_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_run_items" ADD CONSTRAINT "promotion_run_items_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_run_items" ADD CONSTRAINT "promotion_run_items_school_id_run_id_fkey" FOREIGN KEY ("school_id", "run_id") REFERENCES "promotion_runs"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_run_items" ADD CONSTRAINT "promotion_run_items_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_run_items" ADD CONSTRAINT "promotion_run_items_school_id_from_enrollment_id_fkey" FOREIGN KEY ("school_id", "from_enrollment_id") REFERENCES "student_enrollments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_run_items" ADD CONSTRAINT "promotion_run_items_school_id_to_enrollment_id_fkey" FOREIGN KEY ("school_id", "to_enrollment_id") REFERENCES "student_enrollments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Custom SQL (05_Schema.md §0, §2.2, §3.4, §3.5, §5) — not expressible in
-- Prisma: CHECK constraints, partial/NULLS-NOT-DISTINCT unique indexes,
-- trigram (pg_trgm) search indexes, updated_at triggers and RLS (P8-01).
-- ---------------------------------------------------------------------------

-- students: birth date in the past, name length (05_Schema §3.4).
ALTER TABLE "students" ADD CONSTRAINT "students_full_name_length_check" CHECK (char_length("full_name") >= 1 AND char_length("full_name") <= 150);
ALTER TABLE "students" ADD CONSTRAINT "students_date_of_birth_past_check" CHECK ("date_of_birth" IS NULL OR "date_of_birth" < CURRENT_DATE);

-- students: fuzzy search (US-021) + duplicate-suspect detection index.
CREATE INDEX "students_full_name_trgm_idx" ON "students" USING gin ("full_name" gin_trgm_ops);
CREATE INDEX "students_student_code_trgm_idx" ON "students" USING gin ("student_code" gin_trgm_ops);
CREATE INDEX "students_duplicate_idx" ON "students" ("school_id", "date_of_birth", lower("full_name"));

-- guardians: name length + fuzzy search.
ALTER TABLE "guardians" ADD CONSTRAINT "guardians_full_name_length_check" CHECK (char_length("full_name") >= 1 AND char_length("full_name") <= 150);
CREATE INDEX "guardians_full_name_trgm_idx" ON "guardians" USING gin ("full_name" gin_trgm_ops);

-- student_guardians: exactly one primary guardian per student (05_Schema §3.4).
CREATE UNIQUE INDEX "student_guardians_one_primary_key" ON "student_guardians"("student_id") WHERE "is_primary";

-- student_enrollments: positive roll number, coherent dates, one active
-- enrollment per student and year, unique roll inside a section (US-024).
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_roll_no_positive_check" CHECK ("roll_no" IS NULL OR "roll_no" > 0);
ALTER TABLE "student_enrollments" ADD CONSTRAINT "student_enrollments_date_range_check" CHECK ("started_on" IS NULL OR "ended_on" IS NULL OR "ended_on" >= "started_on");
CREATE UNIQUE INDEX "student_enrollments_active_year_key" ON "student_enrollments"("school_id", "student_id", "academic_year_id") WHERE "status" = 'active';
CREATE UNIQUE INDEX "student_enrollments_section_roll_key" ON "student_enrollments"("school_id", "academic_year_id", "section_id", "roll_no") WHERE "status" = 'active' AND "section_id" IS NOT NULL AND "roll_no" IS NOT NULL;

-- teachers: only active|inactive (05_Schema §1 person_status note), one
-- teacher profile per login account, fuzzy name search.
ALTER TABLE "teachers" ADD CONSTRAINT "teachers_status_check" CHECK ("status" IN ('active', 'inactive'));
CREATE UNIQUE INDEX "teachers_school_user_key" ON "teachers"("school_id", "user_id") WHERE "user_id" IS NOT NULL;
CREATE INDEX "teachers_full_name_trgm_idx" ON "teachers" USING gin ("full_name" gin_trgm_ops);

-- teacher_assignments: one row per scope (NULLs count as equal — 05_Schema §3.4).
CREATE UNIQUE INDEX "teacher_assignments_unique_scope_key" ON "teacher_assignments" ("school_id", "teacher_id", "academic_year_id", "class_id", "section_id", "subject_id") NULLS NOT DISTINCT;

-- admission_applications: rejection requires a note; one student per
-- approved application; fuzzy search on the applicant name.
ALTER TABLE "admission_applications" ADD CONSTRAINT "admission_applications_rejection_note_check" CHECK ("status" <> 'rejected' OR ("decision_note" IS NOT NULL AND char_length(btrim("decision_note")) > 0));
CREATE UNIQUE INDEX "admission_applications_student_key" ON "admission_applications"("school_id", "student_id") WHERE "student_id" IS NOT NULL;
CREATE INDEX "admission_applications_applicant_name_trgm_idx" ON "admission_applications" USING gin ("applicant_name" gin_trgm_ops);

-- promotion_runs: status domain + idempotency key reservation.
ALTER TABLE "promotion_runs" ADD CONSTRAINT "promotion_runs_status_check" CHECK ("status" IN ('previewed', 'executed', 'failed'));
CREATE UNIQUE INDEX "promotion_runs_idempotency_key" ON "promotion_runs"("school_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL;

-- updated_at triggers (05_Schema §5).
CREATE TRIGGER students_set_updated_at BEFORE UPDATE ON "students" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER guardians_set_updated_at BEFORE UPDATE ON "guardians" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER student_guardians_set_updated_at BEFORE UPDATE ON "student_guardians" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER student_enrollments_set_updated_at BEFORE UPDATE ON "student_enrollments" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER teachers_set_updated_at BEFORE UPDATE ON "teachers" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER teacher_assignments_set_updated_at BEFORE UPDATE ON "teacher_assignments" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER admission_applications_set_updated_at BEFORE UPDATE ON "admission_applications" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER promotion_runs_set_updated_at BEFORE UPDATE ON "promotion_runs" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER promotion_run_items_set_updated_at BEFORE UPDATE ON "promotion_run_items" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- Row-Level Security (05_Schema.md §2.2 standard set, P1-07 helper).
SELECT app.apply_tenant_isolation('public.students');
SELECT app.apply_tenant_isolation('public.guardians');
SELECT app.apply_tenant_isolation('public.student_guardians');
SELECT app.apply_tenant_isolation('public.student_enrollments');
SELECT app.apply_tenant_isolation('public.teachers');
SELECT app.apply_tenant_isolation('public.teacher_assignments');
SELECT app.apply_tenant_isolation('public.admission_applications');
SELECT app.apply_tenant_isolation('public.promotion_runs');
SELECT app.apply_tenant_isolation('public.promotion_run_items');
