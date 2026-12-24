-- CreateEnum
CREATE TYPE "exam_status" AS ENUM ('draft', 'marks_entry', 'preview', 'published');

-- CreateEnum
CREATE TYPE "mark_status" AS ENUM ('present', 'absent', 'withheld');

-- CreateTable
CREATE TABLE "grading_scales" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "grading_scales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grading_scale_bands" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "scale_id" UUID NOT NULL,
    "min_percent" DECIMAL(5,2) NOT NULL,
    "max_percent" DECIMAL(5,2) NOT NULL,
    "grade_label" TEXT NOT NULL,
    "grade_point" DECIMAL(3,2) NOT NULL,
    "is_pass" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "grading_scale_bands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exams" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "grading_scale_id" UUID NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "status" "exam_status" NOT NULL DEFAULT 'draft',
    "published_at" TIMESTAMPTZ(6),
    "published_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam_subjects" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "max_marks" DECIMAL(6,2) NOT NULL,
    "pass_marks" DECIMAL(6,2) NOT NULL,
    "exam_date" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exam_subjects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam_marks" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "exam_subject_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "status" "mark_status" NOT NULL DEFAULT 'present',
    "marks_obtained" DECIMAL(6,2),
    "entered_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exam_marks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam_results" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "total_marks" DECIMAL(8,2) NOT NULL,
    "percentage" DECIMAL(5,2) NOT NULL,
    "grade_label" TEXT NOT NULL,
    "grade_point" DECIMAL(3,2) NOT NULL,
    "is_pass" BOOLEAN NOT NULL,
    "rank" INTEGER,
    "scale_snapshot" JSONB NOT NULL,
    "calculated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exam_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "result_corrections" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "exam_subject_id" UUID NOT NULL,
    "old_status" "mark_status" NOT NULL,
    "new_status" "mark_status" NOT NULL,
    "old_marks" DECIMAL(6,2),
    "new_marks" DECIMAL(6,2),
    "reason" TEXT NOT NULL,
    "corrected_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "result_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "grading_scales_school_id_name_key" ON "grading_scales"("school_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "grading_scales_school_id_id_key" ON "grading_scales"("school_id", "id");

-- CreateIndex
CREATE INDEX "grading_scale_bands_school_id_scale_id_idx" ON "grading_scale_bands"("school_id", "scale_id");

-- CreateIndex
CREATE UNIQUE INDEX "grading_scale_bands_school_id_id_key" ON "grading_scale_bands"("school_id", "id");

-- CreateIndex
CREATE INDEX "exams_school_id_academic_year_id_class_id_status_idx" ON "exams"("school_id", "academic_year_id", "class_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "exams_school_id_academic_year_id_class_id_name_key" ON "exams"("school_id", "academic_year_id", "class_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "exams_school_id_id_key" ON "exams"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_subjects_exam_id_subject_id_key" ON "exam_subjects"("exam_id", "subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_subjects_school_id_id_key" ON "exam_subjects"("school_id", "id");

-- CreateIndex
CREATE INDEX "exam_marks_school_id_student_id_idx" ON "exam_marks"("school_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_marks_exam_subject_id_student_id_key" ON "exam_marks"("exam_subject_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_marks_school_id_id_key" ON "exam_marks"("school_id", "id");

-- CreateIndex
CREATE INDEX "exam_results_school_id_exam_id_percentage_idx" ON "exam_results"("school_id", "exam_id", "percentage" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "exam_results_exam_id_student_id_key" ON "exam_results"("exam_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_results_school_id_id_key" ON "exam_results"("school_id", "id");

-- CreateIndex
CREATE INDEX "result_corrections_school_id_exam_id_created_at_idx" ON "result_corrections"("school_id", "exam_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "result_corrections_school_id_id_key" ON "result_corrections"("school_id", "id");

-- AddForeignKey
ALTER TABLE "school_settings" ADD CONSTRAINT "school_settings_school_id_default_grading_scale_id_fkey" FOREIGN KEY ("school_id", "default_grading_scale_id") REFERENCES "grading_scales"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grading_scales" ADD CONSTRAINT "grading_scales_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grading_scale_bands" ADD CONSTRAINT "grading_scale_bands_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grading_scale_bands" ADD CONSTRAINT "grading_scale_bands_school_id_scale_id_fkey" FOREIGN KEY ("school_id", "scale_id") REFERENCES "grading_scales"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_school_id_academic_year_id_fkey" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_school_id_class_id_fkey" FOREIGN KEY ("school_id", "class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_school_id_grading_scale_id_fkey" FOREIGN KEY ("school_id", "grading_scale_id") REFERENCES "grading_scales"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_published_by_fkey" FOREIGN KEY ("published_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_subjects" ADD CONSTRAINT "exam_subjects_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_subjects" ADD CONSTRAINT "exam_subjects_school_id_exam_id_fkey" FOREIGN KEY ("school_id", "exam_id") REFERENCES "exams"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_subjects" ADD CONSTRAINT "exam_subjects_school_id_subject_id_fkey" FOREIGN KEY ("school_id", "subject_id") REFERENCES "subjects"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_marks" ADD CONSTRAINT "exam_marks_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_marks" ADD CONSTRAINT "exam_marks_school_id_exam_subject_id_fkey" FOREIGN KEY ("school_id", "exam_subject_id") REFERENCES "exam_subjects"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_marks" ADD CONSTRAINT "exam_marks_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_marks" ADD CONSTRAINT "exam_marks_school_id_enrollment_id_fkey" FOREIGN KEY ("school_id", "enrollment_id") REFERENCES "student_enrollments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_marks" ADD CONSTRAINT "exam_marks_entered_by_fkey" FOREIGN KEY ("entered_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_results" ADD CONSTRAINT "exam_results_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_results" ADD CONSTRAINT "exam_results_school_id_exam_id_fkey" FOREIGN KEY ("school_id", "exam_id") REFERENCES "exams"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_results" ADD CONSTRAINT "exam_results_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_results" ADD CONSTRAINT "exam_results_school_id_enrollment_id_fkey" FOREIGN KEY ("school_id", "enrollment_id") REFERENCES "student_enrollments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "result_corrections" ADD CONSTRAINT "result_corrections_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "result_corrections" ADD CONSTRAINT "result_corrections_school_id_exam_id_fkey" FOREIGN KEY ("school_id", "exam_id") REFERENCES "exams"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "result_corrections" ADD CONSTRAINT "result_corrections_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "result_corrections" ADD CONSTRAINT "result_corrections_school_id_exam_subject_id_fkey" FOREIGN KEY ("school_id", "exam_subject_id") REFERENCES "exam_subjects"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "result_corrections" ADD CONSTRAINT "result_corrections_corrected_by_fkey" FOREIGN KEY ("corrected_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- P11-01 custom objects (05_Schema.md §3.8, §5): CHECKs, EXCLUDE, partial
-- unique, the exam_marks_max_check trigger, default grading scale backfill,
-- triggers, RLS and the result-table REVOKEs.
-- ---------------------------------------------------------------------------

-- CHECK constraints
ALTER TABLE "grading_scale_bands"
  ADD CONSTRAINT "grading_scale_bands_percent_range_check"
    CHECK ("min_percent" >= 0 AND "max_percent" <= 100 AND "min_percent" <= "max_percent");

-- Bands of one scale may not overlap (05_Schema §3.8 EXCLUDE)
ALTER TABLE "grading_scale_bands"
  ADD CONSTRAINT "grading_scale_bands_no_overlap"
    EXCLUDE USING gist ("scale_id" WITH =, numrange("min_percent", "max_percent", '[]') WITH &&);

-- One default grading scale per school (partial unique)
CREATE UNIQUE INDEX "grading_scales_one_default_key"
  ON "grading_scales" ("school_id") WHERE "is_default";

ALTER TABLE "exams"
  ADD CONSTRAINT "exams_date_range_check" CHECK ("starts_on" <= "ends_on");

ALTER TABLE "exam_subjects"
  ADD CONSTRAINT "exam_subjects_max_marks_positive_check" CHECK ("max_marks" > 0),
  ADD CONSTRAINT "exam_subjects_pass_marks_range_check" CHECK ("pass_marks" >= 0 AND "pass_marks" <= "max_marks");

ALTER TABLE "exam_marks"
  ADD CONSTRAINT "exam_marks_marks_obtained_non_negative_check" CHECK ("marks_obtained" IS NULL OR "marks_obtained" >= 0),
  ADD CONSTRAINT "exam_marks_present_requires_marks_check" CHECK ("status" <> 'present' OR "marks_obtained" IS NOT NULL);

ALTER TABLE "result_corrections"
  ADD CONSTRAINT "result_corrections_reason_length_check" CHECK (length("reason") >= 5);

-- updated_at triggers
CREATE TRIGGER "grading_scales_set_updated_at" BEFORE UPDATE ON "grading_scales"
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER "grading_scale_bands_set_updated_at" BEFORE UPDATE ON "grading_scale_bands"
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER "exams_set_updated_at" BEFORE UPDATE ON "exams"
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER "exam_subjects_set_updated_at" BEFORE UPDATE ON "exam_subjects"
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER "exam_marks_set_updated_at" BEFORE UPDATE ON "exam_marks"
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER "exam_results_set_updated_at" BEFORE UPDATE ON "exam_results"
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER "result_corrections_set_updated_at" BEFORE UPDATE ON "result_corrections"
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- exam_marks_max_check (05_Schema §5): marks <= max_marks; a published exam's
-- marks are locked unless the transaction opts into the correction path with
-- SET LOCAL app.allow_published_correction = 'on' (P11-05).
CREATE FUNCTION app.exam_marks_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_max numeric(6,2);
  v_status exam_status;
BEGIN
  SELECT s.max_marks, e.status INTO v_max, v_status
    FROM exam_subjects s
    JOIN exams e ON e.school_id = s.school_id AND e.id = s.exam_id
   WHERE s.id = NEW.exam_subject_id AND s.school_id = NEW.school_id;
  IF v_max IS NULL THEN
    RAISE EXCEPTION 'exam subject % not found for mark row', NEW.exam_subject_id
      USING ERRCODE = '23503';
  END IF;
  IF NEW.marks_obtained IS NOT NULL AND NEW.marks_obtained > v_max THEN
    RAISE EXCEPTION 'marks_obtained (%) exceeds max_marks (%)', NEW.marks_obtained, v_max
      USING ERRCODE = '23514';
  END IF;
  IF v_status = 'published'
     AND COALESCE(current_setting('app.allow_published_correction', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'exam % is published; marks are locked', NEW.exam_subject_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION app.exam_marks_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.exam_marks_guard() FROM sms_app;

CREATE TRIGGER "exam_marks_max_check" BEFORE INSERT OR UPDATE ON "exam_marks"
  FOR EACH ROW EXECUTE FUNCTION app.exam_marks_guard();

-- Default grading scale backfill (P3-07 deferral, P11-01): every school that
-- registered before P11-01 gets the default Bangladeshi GPA-5 scale and a
-- pointer in school_settings.default_grading_scale_id. Runs before RLS is
-- enabled on the new tables (migration role sms_owner).
DO $$
DECLARE
  rec record;
  v_scale_id uuid;
BEGIN
  FOR rec IN
    SELECT s.id AS school_id
      FROM schools s
      JOIN school_settings st ON st.school_id = s.id
     WHERE st.default_grading_scale_id IS NULL
  LOOP
    v_scale_id := uuidv7();
    INSERT INTO grading_scales (id, school_id, name, is_default)
    VALUES (v_scale_id, rec.school_id, 'Default Grading Scale', true);
    INSERT INTO grading_scale_bands
      (school_id, scale_id, min_percent, max_percent, grade_label, grade_point, is_pass)
    VALUES
      (rec.school_id, v_scale_id, 80, 100, 'A+', 5.00, true),
      (rec.school_id, v_scale_id, 70, 79.99, 'A', 4.00, true),
      (rec.school_id, v_scale_id, 60, 69.99, 'A-', 3.50, true),
      (rec.school_id, v_scale_id, 50, 59.99, 'B', 3.00, true),
      (rec.school_id, v_scale_id, 40, 49.99, 'C', 2.00, true),
      (rec.school_id, v_scale_id, 33, 39.99, 'D', 1.00, true),
      (rec.school_id, v_scale_id, 0, 32.99, 'F', 0.00, false);
    UPDATE school_settings
       SET default_grading_scale_id = v_scale_id
     WHERE school_id = rec.school_id;
  END LOOP;
END $$;

-- RLS (enabled + forced, tenant_isolation + platform_read)
SELECT app.apply_tenant_isolation('public.grading_scales');
SELECT app.apply_tenant_isolation('public.grading_scale_bands');
SELECT app.apply_tenant_isolation('public.exams');
SELECT app.apply_tenant_isolation('public.exam_subjects');
SELECT app.apply_tenant_isolation('public.exam_marks');
SELECT app.apply_tenant_isolation('public.exam_results');
SELECT app.apply_tenant_isolation('public.result_corrections');

-- Result rows are never hard-deleted by the runtime role (05_Schema §1)
REVOKE DELETE, TRUNCATE ON "exam_results", "exam_marks", "result_corrections" FROM sms_app;
