-- CreateEnum
CREATE TYPE "attendance_session_status" AS ENUM ('draft', 'finalized', 'cancelled');

-- CreateEnum
CREATE TYPE "attendance_status" AS ENUM ('present', 'absent', 'late', 'excused');

-- CreateTable
CREATE TABLE "attendance_sessions" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "subject_id" UUID,
    "period_no" SMALLINT,
    "session_date" DATE NOT NULL,
    "status" "attendance_session_status" NOT NULL DEFAULT 'draft',
    "taken_by" UUID NOT NULL,
    "finalized_at" TIMESTAMPTZ(6),
    "finalized_by" UUID,
    "reopened_reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_records" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "school_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "status" "attendance_status" NOT NULL,
    "note" TEXT,
    "marked_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "attendance_sessions_school_id_session_date_class_id_idx" ON "attendance_sessions"("school_id", "session_date" DESC, "class_id");

-- CreateIndex
CREATE INDEX "attendance_sessions_school_id_section_id_session_date_idx" ON "attendance_sessions"("school_id", "section_id", "session_date");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_sessions_school_id_id_key" ON "attendance_sessions"("school_id", "id");

-- CreateIndex
CREATE INDEX "attendance_records_school_id_student_id_session_id_idx" ON "attendance_records"("school_id", "student_id", "session_id");

-- CreateIndex
CREATE INDEX "attendance_records_school_id_session_id_status_idx" ON "attendance_records"("school_id", "session_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_records_school_id_id_key" ON "attendance_records"("school_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_records_school_id_session_id_student_id_key" ON "attendance_records"("school_id", "session_id", "student_id");

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_school_id_academic_year_id_fkey" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_school_id_class_id_fkey" FOREIGN KEY ("school_id", "class_id") REFERENCES "classes"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_school_id_section_id_fkey" FOREIGN KEY ("school_id", "section_id") REFERENCES "sections"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_school_id_subject_id_fkey" FOREIGN KEY ("school_id", "subject_id") REFERENCES "subjects"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_taken_by_fkey" FOREIGN KEY ("taken_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_finalized_by_fkey" FOREIGN KEY ("finalized_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_school_id_session_id_fkey" FOREIGN KEY ("school_id", "session_id") REFERENCES "attendance_sessions"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_school_id_student_id_fkey" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_school_id_enrollment_id_fkey" FOREIGN KEY ("school_id", "enrollment_id") REFERENCES "student_enrollments"("school_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_marked_by_fkey" FOREIGN KEY ("marked_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- attendance session slot uniqueness (05_Schema §3.6): NULLS NOT DISTINCT so
-- a session without subject/period is unique too.
CREATE UNIQUE INDEX "attendance_sessions_unique_slot_key" ON "attendance_sessions" ("school_id", "section_id", "session_date", "period_no", "subject_id") NULLS NOT DISTINCT;

-- updated_at triggers (05_Schema §5).
CREATE TRIGGER attendance_sessions_set_updated_at BEFORE UPDATE ON "attendance_sessions" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER attendance_records_set_updated_at BEFORE UPDATE ON "attendance_records" FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- Row-Level Security (05_Schema.md §2.2 standard set, P1-07 helper).
SELECT app.apply_tenant_isolation('public.attendance_sessions');
SELECT app.apply_tenant_isolation('public.attendance_records');
