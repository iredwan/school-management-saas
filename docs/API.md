# API — School Management SaaS

> **Generated from `docs/openapi.json` by `node scripts/generate-api-docs.mjs` (P15-08).**
> Do not edit by hand — regenerate after changing controllers/contracts.
> Interactive docs (dev only): `/api/docs`; prefix `/api/v1`; health probes at the root.

## Conventions

- **Auth:** server-side session cookie `sms_sid` (`__Host-sms_sid` in production, HttpOnly, SameSite=Lax); no bearer tokens.
- **CSRF:** cookie `sms_csrf` + header `X-CSRF-Token` from `GET /api/v1/auth/csrf` on every state-changing request; foreign Origin/Referer rejected.
- **Success envelope:** `{ data, meta: { requestId } }`; lists add `{ items, page, pageSize, totalItems, totalPages }`; feeds add `{ items, nextCursor }`.
- **Error envelope:** `{ error: { code, message, fieldErrors? }, meta: { requestId } }` with the 12 stable codes in `@sms/contracts/errors`.
- **Money:** decimal strings (e.g. `"1250.00"`). **Idempotency:** `Idempotency-Key` header required on payment create, invoice generation, promotion execute, export create.
- **Tenant scope:** derived only from the session (`school_id` never accepted from input); foreign IDs answer `404`.

OpenAPI 3.0.0 · 116 paths.

## Endpoints

| Method | Path | Tags | Summary | Request body |
|---|---|---|---|---|
| GET | `/api/v1/academic-years` | AcademicYears | AcademicYearsController_list |  |
| POST | `/api/v1/academic-years` | AcademicYears | AcademicYearsController_create | yes |
| DELETE | `/api/v1/academic-years/{id}` | AcademicYears | AcademicYearsController_remove |  |
| GET | `/api/v1/academic-years/{id}` | AcademicYears | AcademicYearsController_getOne |  |
| PATCH | `/api/v1/academic-years/{id}` | AcademicYears | AcademicYearsController_update | yes |
| POST | `/api/v1/academic-years/{id}/set-current` | AcademicYears | AcademicYearsController_setCurrent |  |
| GET | `/api/v1/admissions` | Admissions | AdmissionsController_list |  |
| POST | `/api/v1/admissions` | Admissions | AdmissionsController_create | yes |
| GET | `/api/v1/admissions/{id}` | Admissions | AdmissionsController_getOne |  |
| PATCH | `/api/v1/admissions/{id}` | Admissions | AdmissionsController_update | yes |
| POST | `/api/v1/admissions/{id}/transition` | Admissions | AdmissionsController_transition | yes |
| GET | `/api/v1/attendance/sessions` | Attendance | AttendanceController_listSessions |  |
| POST | `/api/v1/attendance/sessions` | Attendance | AttendanceController_openSession | yes |
| GET | `/api/v1/attendance/sessions/{id}` | Attendance | AttendanceController_getSession |  |
| POST | `/api/v1/attendance/sessions/{id}/finalize` | Attendance | AttendanceController_finalizeSession |  |
| PUT | `/api/v1/attendance/sessions/{id}/records` | Attendance | AttendanceController_putRecords | yes |
| POST | `/api/v1/attendance/sessions/{id}/reopen` | Attendance | AttendanceController_reopenSession | yes |
| GET | `/api/v1/attendance/summary` | Attendance | AttendanceController_summary |  |
| GET | `/api/v1/audit-logs` | AuditLogs | AuditLogsController_list |  |
| POST | `/api/v1/auth/active-school` | Auth | AuthController_setActiveSchool | yes |
| GET | `/api/v1/auth/csrf` | Auth | AuthController_getCsrf |  |
| POST | `/api/v1/auth/forgot-password` | Auth | AuthController_forgotPassword | yes |
| GET | `/api/v1/auth/google` | Auth | AuthController_googleStart |  |
| GET | `/api/v1/auth/google/callback` | Auth | AuthController_googleCallback |  |
| POST | `/api/v1/auth/login` | Auth | AuthController_login | yes |
| POST | `/api/v1/auth/logout` | Auth | AuthController_logout |  |
| GET | `/api/v1/auth/me` | Auth | AuthController_getMe |  |
| POST | `/api/v1/auth/password` | Auth | AuthController_changePassword | yes |
| POST | `/api/v1/auth/register` | Auth | AuthController_register | yes |
| POST | `/api/v1/auth/resend-verification` | Auth | AuthController_resendVerification | yes |
| POST | `/api/v1/auth/reset-password` | Auth | AuthController_resetPassword | yes |
| DELETE | `/api/v1/auth/sessions` | Auth | AuthController_revokeOtherSessions |  |
| GET | `/api/v1/auth/sessions` | Auth | AuthController_listSessions |  |
| DELETE | `/api/v1/auth/sessions/{id}` | Auth | AuthController_revokeSession |  |
| POST | `/api/v1/auth/verify-email` | Auth | AuthController_verifyEmail | yes |
| GET | `/api/v1/classes` | Classes | ClassesController_list |  |
| POST | `/api/v1/classes` | Classes | ClassesController_create | yes |
| DELETE | `/api/v1/classes/{id}` | Classes | ClassesController_remove |  |
| GET | `/api/v1/classes/{id}` | Classes | ClassesController_getOne |  |
| PATCH | `/api/v1/classes/{id}` | Classes | ClassesController_update | yes |
| GET | `/api/v1/classes/{id}/subjects` | Classes | ClassesController_listSubjects |  |
| POST | `/api/v1/classes/{id}/subjects` | Classes | ClassesController_assignSubject | yes |
| DELETE | `/api/v1/classes/{id}/subjects/{subjectId}` | Classes | ClassesController_unassignSubject |  |
| GET | `/api/v1/dashboard/activity` | Dashboard | DashboardController_activity |  |
| GET | `/api/v1/dashboard/summary` | Dashboard | DashboardController_summary |  |
| GET | `/api/v1/exams` | Exams | ExamsController_listExams |  |
| POST | `/api/v1/exams` | Exams | ExamsController_createExam | yes |
| GET | `/api/v1/exams/{id}` | Exams | ExamsController_getExam |  |
| PATCH | `/api/v1/exams/{id}` | Exams | ExamsController_updateExam | yes |
| GET | `/api/v1/exams/{id}/corrections` | Exams | ExamsController_listCorrections |  |
| GET | `/api/v1/exams/{id}/marks` | Exams | ExamsController_getMarksGrid |  |
| PUT | `/api/v1/exams/{id}/marks` | Exams | ExamsController_saveMarks | yes |
| POST | `/api/v1/exams/{id}/results/{studentId}/corrections` | Exams | ExamsController_correctResult | yes |
| POST | `/api/v1/exams/{id}/status` | Exams | ExamsController_updateExamStatus | yes |
| GET | `/api/v1/fee-structures` | Fees | FeesController_listFeeStructures |  |
| POST | `/api/v1/fee-structures` | Fees | FeesController_createFeeStructure | yes |
| PATCH | `/api/v1/fee-structures/{id}` | Fees | FeesController_updateFeeStructure | yes |
| GET | `/api/v1/fee-types` | Fees | FeesController_listFeeTypes |  |
| POST | `/api/v1/fee-types` | Fees | FeesController_createFeeType | yes |
| PATCH | `/api/v1/fee-types/{id}` | Fees | FeesController_updateFeeType | yes |
| POST | `/api/v1/files` | Files | FilesController_upload |  |
| DELETE | `/api/v1/files/{id}` | Files | FilesController_remove |  |
| GET | `/api/v1/files/{id}` | Files | FilesController_get |  |
| GET | `/api/v1/files/{id}/content` | Files | FilesController_content |  |
| GET | `/api/v1/grading-scales` | Exams | ExamsController_listGradingScales |  |
| POST | `/api/v1/grading-scales` | Exams | ExamsController_createGradingScale | yes |
| PATCH | `/api/v1/grading-scales/{id}` | Exams | ExamsController_updateGradingScale | yes |
| GET | `/api/v1/invitations` | Invitations | InvitationsController_list |  |
| POST | `/api/v1/invitations` | Invitations | InvitationsController_create | yes |
| DELETE | `/api/v1/invitations/{id}` | Invitations | InvitationsController_revoke |  |
| POST | `/api/v1/invitations/{id}/resend` | Invitations | InvitationsController_resend |  |
| POST | `/api/v1/invitations/accept` | Invitations | InvitationsController_accept | yes |
| GET | `/api/v1/invitations/preview` | Invitations | InvitationsController_preview |  |
| GET | `/api/v1/invoices` | Fees | FeesController_listInvoices |  |
| POST | `/api/v1/invoices` | Fees | FeesController_createInvoice | yes |
| GET | `/api/v1/invoices/{id}` | Fees | FeesController_getInvoice |  |
| PATCH | `/api/v1/invoices/{id}` | Fees | FeesController_updateInvoice | yes |
| POST | `/api/v1/invoices/{id}/void` | Fees | FeesController_voidInvoice | yes |
| POST | `/api/v1/invoices/generate` | Fees | FeesController_generateInvoices | yes |
| POST | `/api/v1/invoices/generate/preview` | Fees | FeesController_generatePreview | yes |
| GET | `/api/v1/notices` | Notices | NoticesController_list |  |
| POST | `/api/v1/notices` | Notices | NoticesController_create | yes |
| DELETE | `/api/v1/notices/{id}` | Notices | NoticesController_remove |  |
| GET | `/api/v1/notices/{id}` | Notices | NoticesController_get |  |
| PATCH | `/api/v1/notices/{id}` | Notices | NoticesController_update | yes |
| POST | `/api/v1/notices/{id}/archive` | Notices | NoticesController_archive |  |
| POST | `/api/v1/notices/{id}/attachments` | Notices | NoticesController_attach | yes |
| DELETE | `/api/v1/notices/{id}/attachments/{fileId}` | Notices | NoticesController_detach |  |
| POST | `/api/v1/notices/{id}/publish` | Notices | NoticesController_publish | yes |
| POST | `/api/v1/notices/{id}/read` | Notices | NoticesController_markRead |  |
| GET | `/api/v1/notices/feed` | Notices | NoticesController_feed |  |
| GET | `/api/v1/payments` | Fees | FeesController_listPayments |  |
| POST | `/api/v1/payments` | Fees | FeesController_recordPayment | yes |
| GET | `/api/v1/payments/{id}` | Fees | FeesController_getPayment |  |
| POST | `/api/v1/payments/{id}/reject` | Fees | FeesController_rejectPayment | yes |
| POST | `/api/v1/payments/{id}/verify` | Fees | FeesController_verifyPayment | yes |
| POST | `/api/v1/payments/{id}/void` | Fees | FeesController_voidPayment | yes |
| GET | `/api/v1/platform/audit-logs` | Platform | PlatformController_auditLogs |  |
| GET | `/api/v1/platform/schools` | Platform | PlatformController_listSchools |  |
| POST | `/api/v1/platform/schools/{id}/approve` | Platform | PlatformController_approveSchool | yes |
| POST | `/api/v1/platform/schools/{id}/archive` | Platform | PlatformController_archiveSchool | yes |
| POST | `/api/v1/platform/schools/{id}/support` | Platform | PlatformController_startSupport |  |
| POST | `/api/v1/platform/schools/{id}/suspend` | Platform | PlatformController_suspendSchool | yes |
| DELETE | `/api/v1/platform/support` | Platform | PlatformController_stopSupport |  |
| GET | `/api/v1/platform/users` | Platform | PlatformController_searchUsers |  |
| POST | `/api/v1/promotions/execute` | Promotions | PromotionsController_execute | yes |
| POST | `/api/v1/promotions/preview` | Promotions | PromotionsController_preview | yes |
| GET | `/api/v1/reports/attendance` | Reports | ReportsController_attendance |  |
| GET | `/api/v1/reports/exports` | Reports | ReportsController_listExports |  |
| POST | `/api/v1/reports/exports` | Reports | ReportsController_createExport | yes |
| GET | `/api/v1/reports/exports/{id}/download` | Reports | ReportsController_downloadExport |  |
| GET | `/api/v1/reports/fees` | Reports | ReportsController_fees |  |
| GET | `/api/v1/reports/results` | Reports | ReportsController_results |  |
| GET | `/api/v1/reports/students` | Reports | ReportsController_students |  |
| GET | `/api/v1/results` | Exams | ExamsController_listResults |  |
| GET | `/api/v1/schools/current` | Schools | SchoolsController_getCurrent |  |
| PATCH | `/api/v1/schools/current` | Schools | SchoolsController_updateCurrent | yes |
| GET | `/api/v1/schools/current/settings` | Schools | SchoolsController_getSettings |  |
| PATCH | `/api/v1/schools/current/settings` | Schools | SchoolsController_updateSettings | yes |
| GET | `/api/v1/sections` | Sections | SectionsController_list |  |
| POST | `/api/v1/sections` | Sections | SectionsController_create | yes |
| DELETE | `/api/v1/sections/{id}` | Sections | SectionsController_remove |  |
| GET | `/api/v1/sections/{id}` | Sections | SectionsController_getOne |  |
| PATCH | `/api/v1/sections/{id}` | Sections | SectionsController_update | yes |
| GET | `/api/v1/students` | Students | StudentsController_list |  |
| POST | `/api/v1/students` | Students | StudentsController_create | yes |
| GET | `/api/v1/students/{id}` | Students | StudentsController_getOne |  |
| PATCH | `/api/v1/students/{id}` | Students | StudentsController_update | yes |
| POST | `/api/v1/students/{id}/deactivate` | Students | StudentsController_deactivate |  |
| GET | `/api/v1/students/{id}/enrollments` | Students | StudentsController_listEnrollments |  |
| POST | `/api/v1/students/{id}/photo` | Students | StudentsController_setPhoto | yes |
| POST | `/api/v1/students/{id}/reactivate` | Students | StudentsController_reactivate |  |
| GET | `/api/v1/students/duplicate-suspects` | Students | StudentsController_duplicateSuspects |  |
| GET | `/api/v1/subjects` | Subjects | SubjectsController_list |  |
| POST | `/api/v1/subjects` | Subjects | SubjectsController_create | yes |
| DELETE | `/api/v1/subjects/{id}` | Subjects | SubjectsController_remove |  |
| GET | `/api/v1/subjects/{id}` | Subjects | SubjectsController_getOne |  |
| PATCH | `/api/v1/subjects/{id}` | Subjects | SubjectsController_update | yes |
| GET | `/api/v1/teachers` | Teachers | TeachersController_list |  |
| POST | `/api/v1/teachers` | Teachers | TeachersController_create | yes |
| GET | `/api/v1/teachers/{id}` | Teachers | TeachersController_getOne |  |
| PATCH | `/api/v1/teachers/{id}` | Teachers | TeachersController_update | yes |
| GET | `/api/v1/teachers/{id}/assignments` | Teachers | TeachersController_listAssignments |  |
| POST | `/api/v1/teachers/{id}/assignments` | Teachers | TeachersController_createAssignment | yes |
| DELETE | `/api/v1/teachers/{id}/assignments/{assignmentId}` | Teachers | TeachersController_removeAssignment |  |
| POST | `/api/v1/teachers/{id}/deactivate` | Teachers | TeachersController_deactivate |  |
| POST | `/api/v1/teachers/{id}/photo` | Teachers | TeachersController_setPhoto | yes |
| POST | `/api/v1/teachers/{id}/reactivate` | Teachers | TeachersController_reactivate |  |
| GET | `/api/v1/users` | Users | UsersController_list |  |
| DELETE | `/api/v1/users/{id}` | Users | UsersController_remove |  |
| POST | `/api/v1/users/{id}/reactivate` | Users | UsersController_reactivate |  |
| PATCH | `/api/v1/users/{id}/role` | Users | UsersController_changeRole | yes |
| POST | `/api/v1/users/{id}/suspend` | Users | UsersController_suspend |  |
| GET | `/health/live` | Health | HealthController_getLive |  |
| GET | `/health/ready` | Health | HealthController_getReady |  |

## Components

- `ErrorEnvelope`
- `PageMeta`
- `PageQueryBase`
- `PaginatedResponse`

## Further reference

- Full request/response JSON schemas: `docs/openapi.json`.
- Auth/session/CSRF rules: `docs/SECURITY.md` and Business Spec §4.
- Every route is guarded by Session → CSRF → Tenant → VerifiedEmail → Permission (TRD §3.3).
