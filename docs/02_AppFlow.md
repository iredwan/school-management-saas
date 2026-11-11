# 02 — App Flow (screen-by-screen state machine)

> **Read order:** 2 of 6 · **Depends on:** `01_PRD.md` · **Consumed by:** frontend tasks in `06_Plan.md`
> Every screen below MUST implement the four universal states (§1.2). Every mutation button follows the submit state machine (§7.2). Permission keys come from `packages/contracts` (`04_TRD.md` §6). Hiding a button is UX only; the API enforces authorization.

---

## 1. Global conventions

### 1.1 Session & route guard
- Auth is a server-side session in an `HttpOnly; Secure; SameSite=Lax` cookie. The browser never sees a token.
- `src/proxy.ts` (Next.js 16 name for middleware) only checks *cookie presence* to redirect early. The authoritative check is `GET /api/v1/auth/me` (cached by TanStack Query key `['me']`, `staleTime` 60 s).
- `/app/**` requires: authenticated → email verified → active school selected → permission for the page. Failure routes:

| Condition | Redirect |
|---|---|
| No/expired session | `/login?next=<encoded original path>` (only same-origin relative paths accepted for `next`) |
| Email not verified | `/verify-email` |
| Multiple schools, none active | `/select-school` |
| Zero memberships | `/no-school` (explains; offers sign-out / accept-invite help) |
| Authenticated but lacks permission | `/403` |
| School suspended | `/suspended` (read-only info page + sign-out) |

### 1.2 Universal screen states
Every data screen renders exactly one of:

| State | Trigger | UI |
|---|---|---|
| `loading` | first fetch | Skeleton matching final layout (no spinner-only screens) |
| `empty` | success, `totalItems=0` | `EmptyState`: icon + one-line reason + primary CTA (if permitted). If filters are active → "No results" + **Clear filters** |
| `error` | non-401/403 failure | `ErrorState`: friendly message + **Retry** + `requestId` (copyable). Previously loaded data stays visible if refetch fails (stale + banner) |
| `ready` | success | Content |

### 1.3 API error → UI mapping (global handler in `lib/api/client.ts`)

| HTTP / code | Behaviour |
|---|---|
| `401 UNAUTHENTICATED` | Clear `['me']`, redirect to `/login?next=…`; show toast "Session expired" once |
| `403 FORBIDDEN` | Page-level → `/403`; action-level → toast "You don't have permission" |
| `403 EMAIL_NOT_VERIFIED` | Redirect `/verify-email` |
| `404 NOT_FOUND` | Page-level → `/404` (also used for cross-tenant IDs; never hint existence) |
| `409 CONFLICT` | Inline message on the form/row ("changed by someone else — reload") with **Reload** |
| `413/415` | Inline in `FileDropzone` with the allowed types/size |
| `422 VALIDATION_ERROR` | Map `fieldErrors` onto form fields; focus first invalid field; announce via `aria-live` |
| `429 RATE_LIMITED` | Disable the action; show countdown from `Retry-After` |
| `5xx` / network | `ErrorState` or toast "Couldn't reach server" + Retry; idempotent mutations auto-reuse the same `Idempotency-Key` on retry |

### 1.4 Global app shell (`/app/**`)
`Topbar` (56 px): school switcher (only if >1 membership) · global notice bell (links `/app/notices`) · theme toggle · profile menu (Profile, Sign out). `Sidebar` (264 px, collapsible to 72 px, drawer on `<lg`): items rendered only if the user has the permission. Skip-link "Skip to content" is the first focusable element. Idle warning modal at 5 min before idle timeout: **Stay signed in** (calls `GET /auth/me`) / **Sign out**.

---

## 2. Auth state machine

```mermaid
stateDiagram-v2
    [*] --> Anonymous
    Anonymous --> Registering: open /register
    Registering --> OtpPending: submit ok (account created, email sent)
    Registering --> Registering: 422 field errors
    Anonymous --> LoggingIn: submit /login
    LoggingIn --> OtpPending: credentials ok but email unverified
    LoggingIn --> Anonymous: 401 generic "Invalid email or password"
    LoggingIn --> LoggedIn: ok + verified
    Anonymous --> GoogleRedirect: click "Continue with Google"
    GoogleRedirect --> LoggedIn: callback ok (email_verified=true)
    GoogleRedirect --> Anonymous: /auth/error?code=...
    OtpPending --> EmailVerified: correct OTP
    OtpPending --> OtpPending: wrong OTP (attempts-1) / resend (cooldown 60s)
    OtpPending --> OtpLocked: 5 failed attempts
    OtpLocked --> OtpPending: resend new OTP (after cooldown)
    EmailVerified --> LoggedIn: auto-login
    LoggedIn --> SchoolSelected: 1 membership (auto) or user picks one
    LoggedIn --> NoSchool: 0 memberships
    SchoolSelected --> SchoolSelected: switch school
    SchoolSelected --> Anonymous: sign out / idle expiry / revoked
    Anonymous --> ResetRequested: /forgot-password submit
    ResetRequested --> ResetForm: open emailed link
    ResetForm --> Anonymous: success (all sessions revoked) -> /login
    ResetForm --> ResetForm: token invalid/expired -> show "Request a new link"
```

---

## 3. Route map

| Route | Roles / permission | Purpose |
|---|---|---|
| `/login` `/register` `/verify-email` `/forgot-password` `/reset-password` `/accept-invite` | public | Auth |
| `/auth/error` | public | Google/OIDC failure landing |
| `/select-school` `/no-school` `/suspended` | authenticated | Context |
| `/403` `/404` `/500` (global error boundary) | any | Errors |
| `/app/dashboard` | any member | Summary + recent activity |
| `/app/students` `/new` `/[id]` `/[id]/edit` | `students.read` / `students.write` | Students |
| `/app/teachers` `/new` `/[id]` `/[id]/edit` | `teachers.read` / `teachers.write` | Teachers |
| `/app/admissions` `/new` `/[id]` | `admissions.review` | Applications |
| `/app/promotions` | `promotions.execute` | Year-end promotion |
| `/app/academic-years` `/classes` `/sections` `/subjects` | read: any member; write: School Admin | Structure |
| `/app/attendance` `/app/attendance/take` `/app/attendance/sessions/[id]` | `attendance.read` / `.write` | Attendance |
| `/app/fees/invoices` `/app/fees/invoices/[id]` `/app/fees/payments` `/app/fees/payments/[id]` `/app/fees/setup` | `fees.*` | Finance |
| `/app/exams` `/app/exams/[id]` `/app/exams/[id]/marks` `/app/results` | `exams.manage` / `marks.enter` / results | Assessment |
| `/app/notices` `/app/notices/new` | `notices.read` / `.publish` | Notices |
| `/app/reports` | `reports.view` | Reports & exports |
| `/app/users` | `users.read` | Users, invitations |
| `/app/audit-logs` | `audit.read` | Audit |
| `/app/settings` | School Admin | School + policy settings |
| `/app/profile` | any | Password, sessions, theme/language |
| `/platform/schools` `/platform/users` `/platform/audit-logs` | `super_admin` only | Operations |

---

## 4. Public & auth screens

| Screen | Fields / actions | Success → | Errors & edge cases |
|---|---|---|---|
| **/register** | name, email, password (live strength hint, show/hide), school name, "Continue with Google" | `/verify-email?email=…` | 422 → field errors. If email exists: **same success screen** (generic) and an email explaining the situation. Submit disabled while pending (no double submit). 429 → countdown |
| **/verify-email** | 6 single-digit inputs (paste support, `inputmode=numeric`, `autocomplete=one-time-code`), **Verify**, **Resend** (60 s countdown) | auto-login → `/select-school` or `/app/dashboard` | Wrong code: "Incorrect code — N attempts left". Expired: "Code expired — resend". Locked: "Too many attempts — resend a new code". Email-send failure: generic "Couldn't send email, try again" |
| **/login** | email, password, **Sign in**, **Continue with Google**, links to forgot/register | `next` param or `/app/dashboard` | 401 always "Invalid email or password" (never says which). Unverified → `/verify-email`. 429 lockout message with countdown. Suspended user → "Account suspended, contact your school admin" |
| **/forgot-password** | email | Always "If an account exists, we sent a link" | 429 handling. Never reveals existence |
| **/reset-password?token=** | new password + confirm | `/login` with toast "Password updated" | Invalid/expired/used token → page with **Request a new link**. Token removed from URL via `history.replaceState` immediately after load |
| **/accept-invite?token=** | If logged out: set name+password or Google; if logged in as matching email: **Accept** | `/select-school` → school dashboard | Expired/revoked/used → explanatory page + "Ask your admin to resend". Email mismatch → "This invitation is for another email" |
| **/auth/error?code=** | message by code (`google_unverified_email`, `state_mismatch`, `access_denied`) | **Back to sign in** | — |
| **/select-school** | list of schools (name, role badge), click to set active | `/app/dashboard` | Suspended school listed but disabled with reason |

---

## 5. School application screens

Legend: **L** = list/table screen (server pagination, URL state), **F** = form, **D** = detail. All L screens support: search (debounced 300 ms, Enter submits), filters, sort, page size {10,25,50,100}, `Clear filters`, URL sync via `nuqs`.

### 5.1 Dashboard — `/app/dashboard`
Cards (aggregate API, no pagination): students (active), today's attendance % (per permission), outstanding dues (Admin/Accountant), unverified payments count, upcoming exams. **Recent activity** = cursor feed (infinite scroll, 20/batch, `Load more` fallback). Role-aware: Teachers see only attendance & notices; Accountants see finance cards. States: per-card skeleton/error (one failing card never blanks the page).

### 5.2 Students
| Screen | Behaviour |
|---|---|
| **L /app/students** | Columns: photo, student ID, name, class/section (current year), guardian phone, status badge. Filters: academic year, class, section, status, admission status. Sort: name, ID, admission date, class. Row actions (permission-gated): View, Edit, Deactivate (confirm dialog names the student). Teachers see only assigned classes. Empty: "No students yet" + **Add student** |
| **F /app/students/new, /[id]/edit** | Sections: Basic info · Guardians (add multiple, one primary) · Enrollment (year/class/section/roll) · Photo (`FileDropzone`, compress client-side). Duplicate-suspect warning dialog → **Create anyway** / **Cancel**. 409 on stale `version` → "Updated by someone else" + Reload. Leaving with unsaved changes → confirm |
| **D /app/students/[id]** | Tabs: Overview · Enrollment history · Attendance summary · Fees (if permitted) · Documents. Deactivate/Reactivate. 404 for other-tenant IDs |

### 5.3 Teachers
**L** (search name/employee ID/email/phone; filters status, assigned class, subject, joining range) · **F** profile + photo + optional "Link login account" (invite by email) · **D** with **Assignments** tab (add/remove class-section-subject for a year; class-teacher flag). Deactivating a teacher closes assignments but keeps history (confirm dialog explains).

### 5.4 Admissions & promotion
| Screen | Behaviour |
|---|---|
| **L /app/admissions** | Status filter chips; sort by date/name/status |
| **D /app/admissions/[id]** | State machine: `draft → submitted → under_review → approved | rejected`. Buttons shown per state and permission. **Approve** opens dialog (target class/section/year, roll) → creates student + enrollment in one transaction → toast with link to the student. **Reject** requires reason |
| **/app/promotions** | Wizard: ① choose from-year/class/section & to-year/class/section → ② **Preview** table (per-student: eligible / repeat / blocked-with-reason; editable "repeat" toggle) → ③ confirm dialog showing counts → ④ **Execute** (sends `Idempotency-Key`). Result screen lists per-student outcome; **Retry failed only**. Re-opening the same run shows results (no re-execution) |

### 5.5 Academic setup
Four small **L+F** screens (years, classes, sections, subjects). Inline create/edit dialogs. Years: "Set as current" action (confirm). Deactivate instead of delete; delete button absent when referenced (tooltip says why). Year form validates date range and overlap (server returns `fieldErrors`).

### 5.6 Attendance
| Screen | Behaviour |
|---|---|
| **L /app/attendance** | Records/sessions list: date range, class, section, status, subject. Teachers: only assigned scope |
| **/app/attendance/take** | Step 1: pick date (default today), class/section, subject/period (if used) → Step 2: roster; top bar shows **Present N · Absent N · Late N · Excused N**; **Mark all present** then tap exceptions (segmented control per row, ≥ 44 px targets); notes optional → **Save draft** / **Finalize** (confirm). If a session already exists for the key → opens it (never creates a second). Network failure → keep local edits, banner "Not saved — Retry" |
| **/app/attendance/sessions/[id]** | Read-only when finalized and outside edit window; School Admin sees **Reopen/edit** requiring a reason (audited). Teacher edits after window → 403 with explanation |

### 5.7 Fees & payments
| Screen | Behaviour |
|---|---|
| **/app/fees/setup** | Fee types and fee structures (year, class, amount, frequency). Money inputs: decimal text, 2 dp, no floats |
| **L /app/fees/invoices** | Search student/invoice no; filters year, class, fee type, status, due range; columns amount due, discount, paid, **outstanding (server-computed)**. Actions: **Create invoice**, **Generate for class** (preview → confirm, idempotent), **Void** (reason required) |
| **D /app/fees/invoices/[id]** | Charge details, allocations list, **Record payment** shortcut, printable view |
| **L /app/fees/payments** | Filters: status (recorded/verified/rejected/voided), method, date range, verified?; columns receipt no, student, amount, method, status badge (text + icon), recorded by, verified by |
| **D /app/fees/payments/[id]** | Actions by state: `recorded` → **Verify** (blocked for the recorder unless override is on; button shows reason tooltip) · **Reject** (reason) ; `verified` → **Void** (reason; confirmation lists affected invoices); **Print receipt**. Payment form allocates to open invoices (auto "oldest first" or manual); over-allocation blocked client + server; `Idempotency-Key` per submit attempt |

### 5.8 Exams & results
| Screen | Behaviour |
|---|---|
| **L /app/exams** | Filters: year, class, status. **Create exam** (class, year, grading scale, subjects with max/pass marks) |
| **D /app/exams/[id]** | Status machine: `draft → marks_entry → preview → published`. **Publish** requires preview acknowledged; confirm dialog. After publish: marks are locked; **Correct** flow (reason mandatory, logs old→new) |
| **/app/exams/[id]/marks** | Spreadsheet-like grid: students × subject columns; Tab/Enter navigation; per-cell state (present/absent/withheld); inline validation (> max → red + text). Autosave per row with optimistic version; conflict → row highlights **Reload row** |
| **L /app/results** | Student results by exam: total, %, grade, pass/fail; filters year/class/section/subject/exam/published |

### 5.9 Notices
**/app/notices** = infinite-scroll feed (20/batch, `Load more` button always available, "You're all caught up" end state). Composer `/app/notices/new`: title, body (plain text/limited Markdown, sanitized render), audience (everyone / roles / classes), attachments (PDF/images), **Save draft / Publish now / Schedule**. Unread dot per item (optional read-receipts).

### 5.10 Reports — `/app/reports`
Report cards: Student list · Attendance summary · Fee collection & outstanding · Result summary. Each opens a filter panel (date range, year, class) with an on-screen preview table (paginated) and **Export CSV** (confirm dialog shows row count; blocked above limit with "narrow your filters"). **History** tab lists past exports (status, rows, re-download within retention). Every export is audited.

### 5.11 Users & settings
| Screen | Behaviour |
|---|---|
| **L /app/users** | Name, email, role, membership status, email verified, last login. Actions: **Invite user** (email + role), Change role (re-auth dialog + confirm), Suspend/Reactivate, Remove, Resend/Revoke invitation. Blocked actions (self-change, last admin) are disabled with explanatory tooltips; server also refuses (409) |
| **/app/settings** | Tabs: School profile · Locale (timezone, currency) · Policies (attendance edit window, payment self-verify override, student ID format) · Grading scale · Storage usage. Saving uses optimistic `version` |
| **/app/profile** | Change password (re-auth), active sessions list (device, last seen, **Revoke**, **Sign out everywhere**), language, theme |
| **L /app/audit-logs** | Infinite feed with filters (actor, action, date, target type); read-only; export audited |

### 5.12 Platform (Super Admin only)
`/platform/schools`: **L** (status filter) with Approve (pending→active), Suspend (reason; revokes sessions), Archive, **Open as support** (read-only impersonation context, banner "Support mode — actions are logged", every request audited). `/platform/users`: **L** global search. `/platform/audit-logs`: cross-tenant feed.

---

## 6. File upload component — `FileDropzone` state machine

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Validating: file chosen/dropped
    Validating --> Rejected: wrong type / > max size
    Validating --> Compressing: image
    Validating --> Uploading: pdf (no compression)
    Compressing --> Uploading: ok (preview shown, EXIF orientation fixed)
    Compressing --> Uploading: compression failed (send original; server decides)
    Uploading --> Processing: bytes sent (progress 100%)
    Uploading --> Failed: network error
    Uploading --> Idle: user cancels
    Processing --> Ready: server status=ready
    Processing --> Rejected: server 415/422 (corrupt, signature mismatch, too many pixels)
    Failed --> Uploading: Retry
    Rejected --> Idle: choose another
    Ready --> Idle: Remove (confirm; audited delete)
```
Accessible: live region announces each transition; progress is `role="progressbar"`; keyboard-operable picker; error text next to the control.

## 7. Cross-cutting state machines

### 7.1 DataTable
`loading → ready | empty | error`. Changing search/filter/sort/pageSize → `loading` (keep previous rows dimmed, `aria-busy`) with page reset to 1 (except page change itself). Out-of-range page → server returns empty `items`; UI jumps to last valid page. Row selection (bulk) is cleared on filter change. Max bulk selection 100.

### 7.2 Mutation button/form submit
`idle → validating (client Zod) → submitting (button disabled + spinner + aria-busy) → success (toast, invalidate queries, navigate/close) | failure`. Failure kinds: field errors (stay, focus first), conflict (409 banner), network (retry reuses the same `Idempotency-Key`), permission (toast). Destructive actions require a `ConfirmDialog` that names the action and affected record(s); default focus on **Cancel**.

### 7.3 Infinite feed (notices, audit, dashboard activity)
`initial-loading → ready(hasMore) → next-loading → ready | error-next(Retry keeps items) → end(nextCursor=null, no more requests)`. Intersection Observer triggers load; **Load more** button is always present as fallback. Changing filters resets the cursor and items. Duplicate items are de-duplicated by `id`. Rapid scroll never issues two requests for the same cursor. Long feeds are windowed (virtualized) beyond 200 items.

### 7.4 Session timeout
Idle timer resets on API activity. At T-5 min show modal; at expiry the next API call returns 401 → §1.3. Unsaved form drafts are NOT persisted (sensitive data); user is warned before the modal expires if a form is dirty.
