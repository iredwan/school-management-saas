# School Management SaaS — MVP README

## Developer Handoff, Product Requirements & Implementation Plan

> **Project type:** Multi-tenant School Management SaaS
>
> **Primary goal:** একাধিক স্কুল যেন একই প্ল্যাটফর্মে আলাদা, নিরাপদ পরিবেশে নিজেদের শিক্ষার্থী, শিক্ষক, ভর্তি, উপস্থিতি, ফি, পরীক্ষা, ফলাফল, রিপোর্ট ও ব্যবহারকারী পরিচালনা করতে পারে।
>
> **Document status:** MVP implementation specification — v1.1 (senior review-এর পর সংশোধিত; পরিবর্তনের তালিকা §19-এ)
>
> **Audience:** Product owner, frontend developer, backend developer, QA/tester

> **Tech lock (v1.2):** Backend framework হিসেবে **NestJS 12** নির্বাচিত। এই README-র business/product নিয়ম অপরিবর্তিত; তবে প্রযুক্তি-সংক্রান্ত যেকোনো দ্বন্দ্বে `docs/04_TRD.md` চূড়ান্ত। AI coding agent-এর জন্য ছয়টি context ডকুমেন্ট `docs/` ফোল্ডারে এবং root-এ `CLAUDE.md`/`.cursorrules` আছে। Implementation task-এর authoritative তালিকা `docs/06_Plan.md` (এই README-র §10 শুধু business reference)।

### সূচিপত্র

1.  MVP-এর লক্ষ্য ও কাজের সীমা
2.  প্রস্তাবিত প্রযুক্তি
3.  Tenant model ও role permissions
4.  Authentication & email verification
5.  Industry-standard security
6.  Database domain ও core entities (6.2 File upload)
7.  Data table UX standard (7.4 Infinite Scrolling)
8.  API contract
9.  Frontend pages & UX requirements
10. Development plan
11. Required tests & acceptance criteria
12. API list endpoint conventions
13. Observability, backup & operations
14. Deployment requirements
15. Developer handover deliverables
16. Root README setup template
17. Final product rules
18. Open decisions (product owner-কে নিশ্চিত করতে হবে)
19. Revision history

------------------------------------------------------------------------

## 1. MVP-এর লক্ষ্য ও কাজের সীমা

### 1.1 MVP-তে যা অবশ্যই কাজ করবে

1.  একটি প্ল্যাটফর্মে একাধিক স্কুল নিবন্ধন/তৈরি করা যাবে।
2.  প্রতিটি স্কুলের ডেটা অন্য স্কুল থেকে সম্পূর্ণ আলাদা থাকবে।
3.  School Admin, Teacher, Accountant এবং Platform Super Admin-এর অনুমতি
    আলাদা হবে।
4.  শিক্ষার্থী, শিক্ষক, শ্রেণি, শাখা/সেকশন, বিষয়, ভর্তি, শিক্ষাবর্ষ, উপস্থিতি,
    ফি/পেমেন্ট, পরীক্ষা/ফলাফল, নোটিশ ও রিপোর্ট পরিচালনা করা যাবে।
5.  বড় তালিকায় **server-side pagination, search, filter ও sort** থাকবে।
6.  ফাইল আপলোড, private storage, permission-checked download এবং frontend/backend image compression থাকবে।
7.  Email/password দিয়ে অ্যাকাউন্ট তৈরি করা যাবে; email OTP কেবল ইমেইল যাচাইয়ের জন্য ব্যবহৃত হবে।
8.  Google sign-in সমর্থিত হবে।
9.  নিরাপত্তা ব্যবস্থা বিনামূল্যের/ওপেন-সোর্স প্রযুক্তি দিয়ে বাস্তবায়ন করতে হবে; কোনো বাধ্যতামূলক paid security SaaS MVP-এর নির্ভরতা হবে না।
10. Frontend ও Backend আলাদা অ্যাপ/ফোল্ডার এবং আলাদা build/deployment unit হবে।
11. কাজের প্রতিটি ধাপ ছোট, যাচাইযোগ্য task-এ ভাগ হবে।

### 1.2 MVP-এর বাইরে (পরবর্তী পর্যায়)

-   Native Android/iOS app
-   Online live-class/Zoom integration
-   SMS OTP বা paid SMS gateway
-   Advanced payroll, library, transport, hostel, inventory
-   AI analytics
-   Automated payment gateway integration (প্রথম MVP-তে manual payment
    entry/verification যথেষ্ট)
-   Complex timetable generator
-   Multi-language interface beyond agreed MVP language
-   Student/Guardian self-service portal (অভিভাবক বা শিক্ষার্থীর নিজস্ব login)
-   সব ব্যবহারকারীর জন্য multi-factor authentication (TOTP) — তবে Platform Super Admin-এর জন্য MVP-তেই প্রস্তাবিত (দেখুন §4.1.1, D-4)
-   Student bulk CSV import (optional; `docs/06_Plan.md`-এ `P8-11`)

### 1.3 MVP সম্পন্ন হওয়ার সংজ্ঞা

শুধু UI তৈরি হলেই কোনো feature সম্পন্ন নয়। Feature-কে complete ধরা হবে যখন:

-   UI, API, database migration এবং validation তৈরি;
-   role permission ও school tenant isolation পরীক্ষা করা;
-   loading, empty, success এবং error state আছে;
-   pagination/search/filter server-side কাজ করে (যেখানে প্রযোজ্য);
-   automated test এবং manual acceptance check পাস করে;
-   basic accessibility check (keyboard, label, contrast) পাস করেছে;
-   audit log প্রয়োজন হলে লেখা হচ্ছে এবং log-এ sensitive data নেই;
-   README/API documentation (OpenAPI) আপডেট করা হয়েছে।

------------------------------------------------------------------------

## 2. প্রস্তাবিত প্রযুক্তি

| অংশ | প্রযুক্তি | নিয়ম |
|---|---|---|
| Frontend | Next.js App Router + TypeScript | আলাদা `frontend/` অ্যাপ |
| UI | Tailwind CSS | Responsive, reusable components |
| Form validation | React Hook Form + Zod | Client validation; server validation বাধ্যতামূলক |
| Server-state | TanStack Query | API cache, refetch, mutation states |
| Image processing | `sharp` (backend) + `browser-image-compression` | Frontend-এ প্রাথমিক compression; backend-এ বাধ্যতামূলক re-validate, resize ও optimize |
| Table | TanStack Table বা নিজস্ব accessible table | Server-side pagination/filter/sort |
| Backend | Node.js 24 LTS + NestJS 12 (ESM) + TypeScript 6 | আলাদা `backend/` অ্যাপ |
| Database | PostgreSQL | Relational constraints ও indexes |
| ORM/migrations | Prisma | Migration review করে deploy |
| API | REST, version prefix `/api/v1` | OpenAPI/Swagger specification |
| Password hashing | `argon2` (Argon2id) | OWASP-সুপারিশকৃত parameter; দেখুন §4.1.1 |
| Email | Nodemailer + SMTP | Provider-agnostic; local-এ Mailpit |
| File upload parsing | `multer` বা `busboy` (streaming) | Parsing-এর সময়ই size limit enforce |
| Testing | Vitest + Supertest + Playwright | Unit, integration, end-to-end |
| Lint/format | ESLint + Prettier | CI-তে checks |
| Security headers | Helmet | Backend response headers |
| Rate limit | `@nestjs/throttler` | Auth ও sensitive endpoints-এ; একাধিক instance চললে shared store (যেমন PostgreSQL/Redis) |
| Logging | Pino বা structured console logger | Secret/OTP/password log করা যাবে না |
| Local dev infra | Docker Compose | PostgreSQL, Mailpit (SMTP test); **MVP-তে কোনো object storage নেই — ফাইল হোস্টের private ডিস্কে (`STORAGE_DRIVER=local`, ADR-013)** |
| i18n | `next-intl` বা সমতুল্য | UI string hard-code নয় (দেখুন D-3) |

**Version policy:** প্রকল্প শুরুতে compatible stable versions নির্বাচন করে
lockfile commit করতে হবে। Unpinned `latest` dependency production
deployment-এ ব্যবহার করা যাবে না।

Node.js-এর active LTS version `.nvmrc` ও `engines` field-এ pin করতে হবে; CI, local ও production একই major version ব্যবহার করবে। CI-তে `npm ci` ব্যবহার করুন (lockfile-অনুযায়ী reproducible install)।

### 2.1 Repository structure

``` text
school-management-saas/
├── .github/
│   └── workflows/
│       └── ci.yml
├── frontend/
│   ├── src/
│   │   ├── app/
│   │   ├── components/
│   │   ├── features/
│   │   ├── i18n/
│   │   ├── lib/
│   │   ├── hooks/
│   │   ├── types/
│   │   └── styles/
│   ├── public/
│   ├── tests/
│   ├── .env.example
│   └── README.md
├── backend/
│   ├── src/
│   │   ├── config/
│   │   ├── modules/
│   │   │   ├── auth/
│   │   │   ├── schools/
│   │   │   ├── users/
│   │   │   ├── students/
│   │   │   ├── teachers/
│   │   │   ├── academics/
│   │   │   ├── admissions/
│   │   │   ├── attendance/
│   │   │   ├── fees/
│   │   │   ├── exams/
│   │   │   ├── notices/
│   │   │   ├── files/
│   │   │   ├── audit/
│   │   │   ├── dashboard/
│   │   │   └── reports/
│   │   ├── middleware/
│   │   ├── storage/
│   │   ├── utils/
│   │   ├── app.ts
│   │   └── server.ts
│   ├── prisma/
│   │   ├── schema.prisma
│   │   ├── migrations/
│   │   └── seed.ts              # শুধু development/test
│   ├── tests/
│   ├── .env.example
│   └── README.md
├── docs/
│   ├── API.md
│   ├── DATABASE.md
│   ├── SECURITY.md
│   ├── TEST-PLAN.md
│   ├── RUNBOOK.md
│   └── adr/                     # Architecture Decision Records
├── docker-compose.yml           # শুধু local development (Postgres, Mailpit; MinIO নেই — ADR-013)
├── .editorconfig
├── .gitignore
├── .nvmrc
└── README.md
```

**Rule:** Frontend-এ database credentials, SMTP credentials, Google
client secret বা অন্য server secret রাখা যাবে না। Frontend এবং backend-এর
`.env` আলাদা হবে।

------------------------------------------------------------------------

## 3. Tenant model ও role permissions

### 3.1 Multi-tenancy

-   একটি PostgreSQL database ও shared schema ব্যবহার করা যেতে পারে।
-   প্রতিটি school-owned table-এ `school_id` থাকবে, যদি টেবিলটি
    school-specific হয়।
-   Backend-এ authenticated user-এর active school membership যাচাই করে
    `school_id` server-side নির্ধারণ করতে হবে।
-   Request body/query থেকে পাওয়া `school_id`-কে বিশ্বাস করে access দেওয়া
    যাবে না।
-   স্কুল-ভিত্তিক unique constraint প্রয়োজন হলে `(school_id, field)`
    composite unique constraint ব্যবহার করতে হবে।
-   School-owned record-এর foreign key-গুলোতে school boundary নিশ্চিত করতে
    হবে।
-   প্রতিটি list/detail/update/delete API-তে tenant isolation enforce
    করতে হবে।
-   `Platform Super Admin`-এর cross-tenant access কেবল স্পষ্টভাবে অনুমোদিত
    platform support/admin action-এর জন্য; প্রতিটি such action audit log-এ
    থাকবে।
-   **Active school context:** একজন user একাধিক স্কুলের member হলে active school server-side session-এ সংরক্ষিত হবে (অথবা প্রতিটি request-এর `X-School-Id` header membership-এর বিপরীতে যাচাই হবে)। Header/query/body-র মান যাচাই ছাড়া বিশ্বাসযোগ্য নয়।
-   **Defense in depth:** tenant-scoped data access একটি কেন্দ্রীয় layer দিয়ে হবে (যেমন Prisma client extension/repository helper, যা প্রতিটি query-তে `school_id` যুক্ত করে); প্রতিটি handler-এ হাতে `where: { schoolId }` লেখার ওপর একা নির্ভর করা যাবে না। অতিরিক্ত সুরক্ষা হিসেবে PostgreSQL Row-Level Security (RLS) মূল্যায়ন করুন।
-   **Cross-tenant response:** অন্য স্কুলের record ID দিয়ে request এলে `404 Not Found` দিন (`403` নয়), যাতে record-এর অস্তিত্ব প্রকাশ না পায়।
-   **School lifecycle:** `pending → active → suspended → archived`। Suspended স্কুলের সব user-এর login/API access বন্ধ হবে (Platform Super Admin বাদে) এবং active session revoke হবে; data মুছবে না।

### 3.2 Role matrix

| Feature | Platform Super Admin | School Admin | Teacher | Accountant |
|---|---|---|---|---|
| School/tenant তৈরি ও suspend | হ্যাঁ | না (শুধু sign-up-এর সময় নিজের স্কুল তৈরি — D-1) | না | না |
| School settings | Support/limited | হ্যাঁ | না | না |
| User ও role management | Platform scope | নিজ স্কুলে | না | না |
| Class/section/subject | Support | হ্যাঁ | Read-only/assigned | Read-only |
| Student management | Support | হ্যাঁ | Assigned class-এ সীমিত | প্রয়োজনমতো read-only |
| Teacher management | Support | হ্যাঁ | নিজের profile | না |
| Admission/enrollment/promotion | Support | হ্যাঁ | সীমিত read-only | read-only |
| Attendance | Support | সব শ্রেণি | Assigned class/subject অনুযায়ী | না |
| Fees/payments | Support | হ্যাঁ | না | হ্যাঁ |
| Exams/results | Support | হ্যাঁ | অনুমোদিত পরীক্ষা/শ্রেণি | না |
| Notices | Support/platform notice | হ্যাঁ (তৈরি/প্রকাশ) | নিজ শ্রেণির notice (অনুমতি সাপেক্ষে) | audience অনুযায়ী read-only |
| Files/documents | Support | হ্যাঁ (নিজ স্কুলে) | নিজ scope-এর | নিজ scope-এর (finance documents) |
| Reports | Platform reports | School reports | সীমিত academic reports | Finance reports |
| Audit logs | Platform scope | নিজের স্কুলের অনুমোদিত log | নিজের action সীমিত | নিজের finance action সীমিত |

**Implementation requirement:** শুধু frontend-এ button লুকিয়ে permission
control সম্পন্ন হবে না। প্রতিটি backend endpoint-এ authentication + tenant
check + role/permission check থাকতে হবে। প্রয়োজন হলে role-এর পাশাপাশি
granular permission key ব্যবহার করতে হবে, যেমন `students.read`,
`students.update`, `fees.payments.verify`।

### 3.3 Baseline permission keys (প্রস্তাবিত)

Role-কে সরাসরি hard-code না করে permission key-র সেট হিসেবে সংজ্ঞায়িত করুন; role = permission-এর default bundle। নতুন endpoint যোগ হলে নতুন key `docs/SECURITY.md`-এ লিখতে হবে।

| Permission key | অর্থ | Default role |
|---|---|---|
| `users.read`, `users.manage` | ইউজার তালিকা; invite/suspend/role change | School Admin |
| `students.read`, `students.write` | Student দেখা; তৈরি/সম্পাদনা | School Admin; Teacher (read, assigned scope) |
| `teachers.read`, `teachers.write` | Teacher profile ও assignment | School Admin; Teacher (নিজের profile read) |
| `admissions.review`, `promotions.execute` | ভর্তি যাচাই/approve; promotion চালানো | School Admin |
| `attendance.read`, `attendance.write`, `attendance.finalize` | উপস্থিতি দেখা, নেওয়া, finalize | Teacher (assigned scope), School Admin |
| `fees.invoices.manage`, `fees.payments.record`, `fees.payments.verify`, `fees.payments.void` | Invoice ও payment workflow | Accountant, School Admin |
| `exams.manage`, `marks.enter`, `results.publish`, `results.correct` | Exam ও result workflow | School Admin; Teacher (`marks.enter`, assigned scope) |
| `notices.read`, `notices.publish` | Notice দেখা ও প্রকাশ | সব role (read); School Admin (publish) |
| `reports.view`, `reports.export` | Report দেখা ও export | role অনুযায়ী scope-সীমিত |
| `audit.read` | Audit log দেখা | School Admin (নিজ স্কুল), Platform Super Admin |
| `files.upload`, `files.read`, `files.delete` | ফাইল ব্যবস্থাপনা | feature permission-এর সঙ্গে যুক্ত |

**Segregation of duties:** যে ব্যক্তি একটি payment record করেছে, সে একই payment verify করতে পারবে না (ছোট স্কুলের জন্য audit সহ override স্কুল-সেটিং হিসেবে বিবেচনা করা যায় — D-6)।

------------------------------------------------------------------------

## 4. Authentication & email verification

### 4.1 নির্দিষ্ট নিয়ম

-   Sign-up: নাম, ইমেইল, password এবং প্রয়োজনীয় account/school setup তথ্য।
-   Password নিরাপদ hash হিসেবে সংরক্ষণ করতে হবে; Argon2id অগ্রাধিকার,
    অথবা যথাযথভাবে configured bcrypt।
-   Email OTP **শুধু email address verify করার জন্য**। OTP দিয়ে
    passwordless login হবে না।
-   Login হবে email/password অথবা Google sign-in দিয়ে।
-   OTP verify না হওয়া পর্যন্ত email-verified status `false` থাকবে এবং
    verified email প্রয়োজন এমন privileged actions সীমিত থাকবে।
-   Google OAuth/OIDC flow-এ state, nonce এবং PKCE (যেখানে প্রযোজ্য)
    ব্যবহার করতে হবে; Google থেকে পাওয়া email verified claim যাচাই করতে
    হবে।
-   Password reset আলাদা, one-time, expiring reset token দিয়ে হবে; email
    verification OTP পুনরায় ব্যবহার করা যাবে না।
-   Login, OTP send, OTP verify ও password reset endpoints-এ rate
    limiting এবং abuse protection থাকতে হবে।
-   OTP-তে expiry, attempt limit, resend cooldown ও single-use rule
    থাকবে।
-   OTP বা password কখনো logs-এ লেখা যাবে না।
-   OTP plaintext হিসেবে database-এ সংরক্ষণ না করে নিরাপদ hash/HMAC
    সংরক্ষণ করতে হবে।
-   OTP resend করলে পুরোনো OTP invalid করতে হবে।
-   Generic response ব্যবহার করতে হবে যাতে ইমেইল নিবন্ধিত কি না সহজে অনুমান
    করা না যায়।

### 4.1.1 অতিরিক্ত authentication নিয়ম (review-এর পর যুক্ত)

**Sign-up ও school তৈরি**

-   Sign-up-এ প্রথম user (School Admin) এবং স্কুল একটি database transaction-এ তৈরি হবে (দেখুন D-1)।
-   Email আগে থেকে নিবন্ধিত থাকলেও response generic থাকবে; আসল কারণ (যেমন "এই ইমেইলে account আছে, password reset করুন") শুধু ইমেইলে পাঠানো হবে।
-   Platform Super Admin public sign-up দিয়ে তৈরি হবে না; একটি CLI command (`npm run admin:create`) দিয়ে, audit সহ, নিয়ন্ত্রিতভাবে তৈরি হবে।

**Password policy**

-   ন্যূনতম 10 অক্ষর, সর্বোচ্চ 128; unicode অনুমোদিত। NIST SP 800-63B অনুযায়ী দৈর্ঘ্যই মূল — জোর করে complexity rule নয়।
-   সাধারণ/leak হওয়া password reject (open-source common-password list; breached-password API ব্যবহার করলে k-anonymity পদ্ধতি ও privacy যাচাই)।
-   Argon2id parameter OWASP Password Storage Cheat Sheet-এর বর্তমান সুপারিশ অনুযায়ী নির্বাচন করে `docs/SECURITY.md`-এ লিখতে হবে; login-এর সময় rehash (parameter upgrade) সমর্থন থাকবে।
-   User enumeration-এর timing পার্থক্য কমাতে অস্তিত্বহীন user-এর ক্ষেত্রেও dummy hash verify করুন।
-   Password change/reset-এর পর ওই user-এর অন্য সব session revoke হবে এবং notification email যাবে।

**Password reset token**

-   কমপক্ষে 256-bit random token; database-এ শুধু hash; মেয়াদ সর্বোচ্চ 30 মিনিট; single-use; নতুন request এলে পুরোনো token invalid।
-   Reset page-এ `Referrer-Policy: no-referrer` থাকবে এবং token যেন server/proxy log-এ না যায় তা নিশ্চিত করতে হবে।

**Unverified email-এর সীমাবদ্ধতা (সংজ্ঞা)**

-   অনুমোদিত: নিজের profile দেখা, verification OTP request/resend, logout।
-   নিষিদ্ধ: data export, payment verify, role change, user invite, result publish এবং অন্য সব privileged action; backend middleware `requireVerifiedEmail` দিয়ে enforce হবে।

**Google sign-in ও account linking**

-   Google `email_verified=true` না হলে reject।
-   একই email-এ আগে থেকে password account থাকলে স্বয়ংক্রিয় merge নয় — যতক্ষণ না ওই account-এর email verified হয় অথবা user পুরোনো credential দিয়ে link নিশ্চিত করে (pre-hijacking/account-takeover ঝুঁকি)।
-   Identity মিলবে `oauth_accounts(provider, provider_user_id)` দিয়ে; email বদলালে identity বদলায় না।
-   Redirect URI exact-match allowlist; `state` একবার-ব্যবহারযোগ্য।

**Step-up authentication ও MFA (প্রস্তাবিত)**

-   High-risk action (role change, user suspend, payment void, data export)-এর আগে সাম্প্রতিক password re-authentication (যেমন শেষ 10 মিনিটের মধ্যে) চাওয়া হবে।
-   Platform Super Admin-এর জন্য TOTP (RFC 6238) MVP-তে প্রস্তাবিত, কারণ এই role-এর cross-tenant access সবচেয়ে ঝুঁকিপূর্ণ; recovery code hashed থাকবে (D-4)।

### 4.2 OTP-এর প্রস্তাবিত policy

-   6 digit numeric OTP
-   মেয়াদ: 10 মিনিট (configurable)
-   প্রতি OTP-তে সর্বোচ্চ 5টি verify attempt
-   resend cooldown: 60 সেকেন্ড
-   সীমিত সংখ্যক send attempt per account/IP per time window
-   সফল verification-এর পর OTP সঙ্গে সঙ্গে consumed হবে
-   production configuration-এ rate limit/expiry বদলানো যাবে, তবে
    নিরাপত্তা কমিয়ে দেওয়া যাবে না
-   OTP তৈরিতে cryptographically secure RNG (`crypto.randomInt`); HMAC-এর জন্য আলাদা secret (`OTP_HMAC_SECRET`); যাচাইয়ে constant-time comparison।
-   একই user-এর জন্য একসময়ে একটিই active OTP; verify-attempt counter atomic-ভাবে বাড়বে (race condition-এ attempt limit বাইপাস নয়)।
-   Email-এ OTP-র মেয়াদ ও "আপনি request না করলে উপেক্ষা করুন" বার্তা থাকবে; OTP কখনো URL-এ যাবে না।

### 4.3 SMTP / transactional email

SMTP বা transactional email provider credentials `.env`-এ থাকবে; source
code, Git repository, frontend bundle বা log-এ কখনো থাকবে না।
`.env.example`-এ কেবল placeholder থাকবে।

Backend `.env.example`:

``` dotenv
NODE_ENV=development
PORT=4000
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE
FRONTEND_URL=http://localhost:3000
API_BASE_URL=http://localhost:4000
CORS_ALLOWED_ORIGINS=http://localhost:3000
TRUST_PROXY=false

# Secret কমপক্ষে 32 random byte; তৈরির উপায়: openssl rand -base64 48
SESSION_SECRET=replace-with-long-random-secret
SESSION_ABSOLUTE_TTL_HOURS=12
SESSION_IDLE_TTL_MINUTES=60
COOKIE_DOMAIN=
COOKIE_SAME_SITE=lax

GOOGLE_CLIENT_ID=replace-me
GOOGLE_CLIENT_SECRET=replace-me
GOOGLE_REDIRECT_URI=http://localhost:4000/api/v1/auth/google/callback

# Local development-এ Mailpit: SMTP_HOST=localhost, SMTP_PORT=1025, user/password ফাঁকা
SMTP_HOST=replace-me
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=replace-me
SMTP_PASSWORD=replace-me
SMTP_FROM_EMAIL=no-reply@example.com
SMTP_FROM_NAME=School Management SaaS

OTP_TTL_MINUTES=10
OTP_MAX_ATTEMPTS=5
OTP_RESEND_COOLDOWN_SECONDS=60
OTP_HMAC_SECRET=replace-with-another-long-random-secret
PASSWORD_RESET_TTL_MINUTES=30

# Storage: হোস্টের private ডিস্ক ফোল্ডার (MVP-তে কোনো object storage নেই — ADR-013)
STORAGE_DRIVER=local
STORAGE_LOCAL_DIR=/absolute/path/to/storage-private
UPLOAD_MAX_BYTES=5242880
UPLOAD_MAX_PIXELS=25000000

LOG_LEVEL=info
```

Frontend `.env.example` (শুধু public config; কোনো secret নয়):

``` dotenv
NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1
```

-   `.env` এবং `.env.*`-এর secret-bearing files `.gitignore`-এ থাকবে;
    `.env.example` commit করা যাবে।
-   Production secret hosting platform-এর environment/secret settings-এ
    রাখতে হবে।
-   SMTP credentials কোনো developer chat, issue tracker বা source code-এ
    paste করা যাবে না।
-   Provider-এর free tier/limits পরিবর্তিত হতে পারে; deployment-এর আগে
    বর্তমান quota যাচাই করতে হবে।
-   Email delivery ব্যর্থ হলে user-কে safe retry option দেখাতে হবে; OTP বা
    provider error detail প্রকাশ করা যাবে না।
-   Local development/test-এ SMTP test mode ব্যবহার করুন (যেমন Docker Compose-এর Mailpit); real user-কে email পাঠানো যাবে না। Production-এ sender domain-এ SPF, DKIM ও DMARC কনফিগার করতে হবে, নইলে verification email spam-এ যেতে পারে।
-   Email পাঠানো timeout ও retry সহ হবে; provider ধীর হলে request অনির্দিষ্টকাল আটকে থাকবে না।

### 4.4 Session & cookie policy

-   Browser session-এর জন্য `HttpOnly`, `Secure` (production), `SameSite`
    cookie ব্যবহার করুন।
-   Cookie-based auth হলে state-changing request-এ CSRF protection বা
    উপযুক্ত Origin/CSRF strategy থাকতে হবে।
-   Access token/session secret `localStorage`-এ রাখা যাবে না।
-   Session ID login ও privilege change-এর পর rotate করতে হবে।
-   Logout-এ server-side session revoke করতে হবে।
-   Session expiry, idle timeout এবং concurrent session policy document
    করতে হবে।
-   CORS-এ production frontend origin allowlist করতে হবে; wildcard
    origin + credentials একসঙ্গে নয়।

**প্রস্তাবিত default (configurable):**

-   Absolute session lifetime 12 ঘণ্টা, idle timeout 60 মিনিট; "remember me" থাকলে সর্বোচ্চ 14 দিন (finance/admin role-এ বন্ধ রাখা যায়)।
-   Session token কমপক্ষে 256-bit random; browser cookie-তে raw token, database `auth_sessions`-এ শুধু তার hash।
-   Production cookie নামে `__Host-` prefix ব্যবহার করা যায় (`Secure`, `Path=/`, `Domain` ছাড়া) — সেক্ষেত্রে frontend ও API একই site-এ থাকতে হবে (দেখুন §14 topology)।
-   CSRF: `SameSite=Lax` + সব state-changing request-এ `Origin`/`Referer` allowlist যাচাই + custom header (`X-CSRF-Token` double-submit)। GET request-এ state change নিষিদ্ধ।
-   Password change, role change, suspension বা "log out everywhere"-এ সংশ্লিষ্ট session revoke হবে; user নিজের active session তালিকা দেখে revoke করতে পারবে (`/app/profile`)।
-   Concurrent session limit নির্ধারণ ও document করুন (যেমন প্রতি user সর্বোচ্চ 5 active session)।

------------------------------------------------------------------------

## 5. Industry-standard security — বিনামূল্যের/ওপেন-সোর্স ভিত্তি বাধ্যতামূলক

> **গুরুত্বপূর্ণ:** MVP-তে নিরাপত্তার জন্য বাধ্যতামূলক paid security SaaS কেনা
> যাবে না। যতদূর সম্ভব open-source libraries, built-in platform controls
> এবং free-tier tooling ব্যবহার করতে হবে। তবে "security free" মানে
> hosting, domain, email delivery বা incident response সবসময় বিনামূল্যে
> হবে—এমন নিশ্চয়তা নয়। Free-tier limits ও provider terms deployment-এর
> আগে যাচাই করতে হবে।

### 5.1 বাধ্যতামূলক security checklist

-   [ ] OWASP Top 10 এবং OWASP ASVS-এর প্রাসঙ্গিক control ধরে
    implementation review।
-   [ ] HTTPS/TLS production-এ বাধ্যতামূলক; certificate renewal যাচাই।
-   [ ] Password hashing: Argon2id/bcrypt; plaintext password নিষিদ্ধ।
-   [ ] Input validation: সব API input-এ Zod বা সমতুল্য server-side schema
    validation।
-   [ ] SQL injection: Prisma parameterized queries ব্যবহার; raw SQL হলে
    parameter binding বাধ্যতামূলক।
-   [ ] XSS: React escaping বজায় রাখা; untrusted HTML render
    নিষিদ্ধ/কঠোরভাবে sanitize।
-   [ ] CSRF protection: cookie-auth ব্যবস্থার সঙ্গে উপযুক্ত CSRF/Origin
    verification।
-   [ ] Authentication এবং sensitive endpoints-এ rate limit।
-   [ ] Brute-force control, OTP attempt limit, resend cooldown।
-   [ ] Authorization: প্রতিটি endpoint-এ role/permission এবং school
    tenant check।
-   [ ] IDOR protection: record ID জানলেই অন্য স্কুল/অন্য user-এর record
    access করা যাবে না।
-   [ ] Security headers: Helmet, CSP পরিকল্পনা,
    `X-Content-Type-Options`, `Referrer-Policy`, frame protection।
-   [ ] CORS allowlist; credentials ব্যবহার করলে `*` নয়।
-   [ ] Secrets `.env`/secret manager-এ; repository-তে কোনো real secret
    নয়।
-   [ ] Dependency audit: `npm audit`/সমতুল্য, Dependabot বা GitHub
    security alerts-এর free options থাকলে enable।
-   [ ] CI pipeline-এ lint, typecheck, tests এবং dependency/security
    checks।
-   [ ] Structured audit log: login failure, role change,
    student/fee/result edits, payment verification, export এবং admin
    actions।
-   [ ] Logs-এ password, OTP, session cookie, authorization header বা
    sensitive student data নয়।
-   [ ] Database least-privilege account; production DB public access
    বন্ধ/সীমিত।
-   [ ] Database backup ও restore procedure; free-tier backup
    availability যাচাই।
-   [ ] File upload-এ extension, declared MIME এবং file signature/magic bytes যাচাই; random storage key; size/dimension limits; executable/HTML/SVG by default নিষিদ্ধ।
-   [ ] Private storage; public predictable URL নয়। Download/preview-এর প্রতিটি request-এ authentication, role permission ও `school_id` isolation যাচাই।
-   [ ] Upload rate limit, safe error handling, file ownership checks, delete policy এবং upload/delete/download audit events।
-   [ ] Images frontend-এ upload-এর আগে compress/resize হবে এবং backend-এ `sharp` দিয়ে পুনরায় decode, validate, orientation ঠিক, metadata/EXIF strip ও optimize করতে হবে। শুধু frontend validation-কে বিশ্বাস করা যাবে না।
-   [ ] Malware scanning-এর জন্য MVP-তে open-source/self-hosted option বা quarantine workflow মূল্যায়ন; scanner না থাকলে ঝুঁকি ও অনুমোদিত file types সীমিত রাখতে হবে।
-   [ ] Error response-এ stack trace, SQL, secret বা internal
    implementation details প্রকাশ নয়।
-   [ ] Privacy: কেবল প্রয়োজনীয় student/guardian data সংগ্রহ; export ও
    access permission সীমিত।
-   [ ] Data retention, account suspension, deletion ও backup retention
    policy লিখিত থাকতে হবে।
-   [ ] Production deployment-এর আগে security checklist ও
    tenant-isolation test পাস করতে হবে।
-   [ ] Mass assignment প্রতিরোধ: Zod schema `.strict()` — অজানা field reject; `role`, `schoolId`, `emailVerified`-এর মতো field client থেকে কখনো গ্রহণযোগ্য নয়।
-   [ ] Request body size limit (NestJS/Express body-parser `limit`), query/array length limit; ReDoS-প্রবণ regex এড়ানো।
-   [ ] Authenticated ও sensitive response-এ `Cache-Control: no-store`; production-এ HSTS।
-   [ ] Cross-tenant resource access-এ `404` (existence leak নয়) এবং ID enumeration রোধে rate limit।
-   [ ] Secret scanning (pre-commit ও CI) এবং lockfile integrity (`npm ci`)।
-   [ ] Error tracking/monitoring-এ PII scrubbing।
-   [ ] Audit log append-only: application DB role-এর `audit_logs`-এ `UPDATE/DELETE` অনুমতি নেই; retention policy লিখিত।
-   [ ] শিক্ষার্থীরা সাধারণত নাবালক — guardian consent/privacy notice, data minimization এবং প্রযোজ্য স্থানীয় data-protection আইন অনুযায়ী retention/deletion policy product owner/legal-এর সঙ্গে নিশ্চিত করতে হবে (D-8)।

### 5.2 বিনামূল্যের tooling policy

সম্ভব হলে নিচের open-source/free options ব্যবহার করুন:

-   ESLint, Prettier, TypeScript
-   Zod, Helmet, `@nestjs/throttler`, Prisma
-   Vitest, Supertest, Playwright, `axe-core` (accessibility check)
-   `npm audit`, GitHub Dependabot ও GitHub-এর available free repository security features
-   gitleaks বা সমতুল্য open-source secret scanner (pre-commit + CI)
-   OWASP ZAP baseline scan (staging-এ) এবং Trivy (container/dependency scan)
-   CodeQL (public repository-তে free; private repository-তে availability ও শর্ত যাচাই করুন)
-   HTTPS certificate/hosting provider-এর free TLS সুবিধা, যদি উপলভ্য থাকে

কোনো tool-এর free tier-কে স্থায়ী ধরে নেওয়া যাবে না। Provider-এর quota,
data location, log retention, backup, SLA ও terms যাচাই করে সিদ্ধান্ত নিতে
হবে। Security review-এর প্রয়োজন হলে প্রথমে OWASP checklist এবং automated
tests ব্যবহার করুন; paid penetration test MVP-এর hard dependency নয়, কিন্তু
public production deployment-এর আগে ঝুঁকির ভিত্তিতে independent review
বিবেচনা করুন।

### 5.3 Security acceptance tests

1.  School A-এর admin School B-এর student ID ব্যবহার করে record
    দেখতে/পরিবর্তন করতে পারবে না।
2.  Teacher fee payment verify বা অন্য স্কুলের attendance edit করতে পারবে
    না।
3.  Unverified email দিয়ে restricted action করা যাবে না।
4.  Expired/used OTP reject হবে; attempt limit অতিক্রম করলে temporary
    block হবে।
5.  Unauthenticated API request `401`; authenticated but unauthorized
    request `403` দেবে।
6.  SQL injection/XSS test input নিরাপদে reject/escape হবে।
7.  Production response-এ stack trace/secret প্রকাশ হবে না।
8.  Logout-এর পর revoked session আর কাজ করবে না।
9.  CORS অন্য origin-এর credentialed request অনুমোদন করবে না।
10. Sensitive admin/finance action audit log-এ actor, tenant, action,
    target ও timestampসহ থাকবে—কিন্তু secret নয়।
11. Cross-tenant record ID দিয়ে request করলে `404` আসবে এবং response-এ ওই record-এর কোনো তথ্য থাকবে না।
12. Request body-তে অতিরিক্ত field (`schoolId`, `role`) পাঠালে reject হবে; privilege বাড়বে না।
13. Password reset/change-এর পর পুরোনো session কাজ করবে না; reset token দ্বিতীয়বার ব্যবহার করা যাবে না।
14. যে ব্যক্তি payment record করেছে সে একই payment verify করতে পারবে না (segregation of duties)।
15. একই `Idempotency-Key` দিয়ে payment/promotion request পুনরায় পাঠালে duplicate record তৈরি হবে না।
16. Suspended স্কুল বা suspended ব্যবহারকারীর active session অকার্যকর হবে।

------------------------------------------------------------------------

## 6. Database domain ও core entities

প্রাথমিক schema-তে অন্তত নিচের entity থাকবে। Developer
`docs/DATABASE.md`-এ field, relation, index, unique key ও delete policy
বিস্তারিত লিখবে।

| Domain | Tables/entities | মূল নিয়ম |
|---|---|---|
| Tenant | `schools`, `school_settings` | প্রতিটি স্কুলের নিজস্ব ID, status, settings (timezone, currency, grading, attendance policy) |
| Identity | `users`, `password_credentials`, `oauth_accounts`, `auth_sessions`, `email_verification_otps`, `password_reset_tokens` | ইমেইল identity; secret/token শুধু hashed |
| Membership | `school_memberships`, `roles/permissions` বা সমতুল্য, `user_invitations` | User-এর স্কুল ও role নির্ধারণ; invitation token hashed ও expiring |
| Academic setup | `academic_years`, `classes`, `sections`, `subjects` | School-scoped; academic year স্পষ্ট |
| People | `students`, `guardians`, `student_guardians`, `teachers` | Stable person/student identifiers |
| Admission | `admission_applications` | `draft → submitted → under_review → approved/rejected`; approve হলে student record-এর সঙ্গে link |
| Enrollment | `student_enrollments` | শিক্ষার্থী কোন শিক্ষাবর্ষে কোন class/section-এ ছিল তার history |
| Teaching | `teacher_assignments` | Teacher-class-subject সম্পর্ক |
| Attendance | `attendance_sessions`, `attendance_records` | Session + student status; duplicate prevent |
| Finance | `fee_types`, `fee_structures`, `student_invoices`, `payments`, `payment_allocations` | Invoice, payment, allocation আলাদা; reconciliation; invoice/receipt number স্কুল-ভিত্তিক unique |
| Assessment | `exams`, `exam_subjects`, `exam_marks`, `grading_scales` | Exam, subject, marks ও grade rules |
| Communication | `notices`, `notice_audience` | Audience/role/class targeting |
| Governance | `audit_logs` | Critical changes-এর append-only audit trail |
| Operations | `idempotency_keys`, `report_exports` | Duplicate mutation প্রতিরোধ; export history ও audit |
| File storage | `file_assets` | Tenant-scoped metadata; storage key, MIME, size, uploader ও linked record |

### 6.1 Database conventions

-   Primary key: UUID বা consistent ID strategy; পুরো project-এ একই নিয়ম।
-   Timestamps: `created_at`, `updated_at`; প্রয়োজন হলে `deleted_at`।
-   Money: floating-point নয়; PostgreSQL `NUMERIC`/integer minor unit
    ব্যবহার করুন।
-   Date of birth ও academic date-এর জন্য উপযুক্ত date type।
-   Attendance: `(school_id, attendance_session_id, student_id)`-এর মতো
    unique constraint।
-   Enrollment: একজন শিক্ষার্থীর একই শিক্ষাবর্ষে conflicting active
    enrollment আটকাতে constraint/business rule।
-   Payment verification: কে, কখন verify করেছে তা সংরক্ষণ।
-   Financial records hard-delete নয়; correction/reversal/void workflow
    ও audit trail ব্যবহার।
-   Migration ছাড়া production schema হাতে পরিবর্তন নয়।
-   Student promotion-এ আগের enrollment overwrite করা যাবে না; নতুন
    academic-year enrollment তৈরি করতে হবে।
-   সব timestamp `timestamptz` (UTC-তে সংরক্ষণ); display timezone স্কুলের সেটিং অনুযায়ী (D-3)।
-   Money: `NUMERIC(12,2)` (বা integer minor unit) + currency code; Prisma-তে `Decimal`; JavaScript `number` দিয়ে টাকার গণনা নয়।
-   Soft delete (`deleted_at`) থাকলে unique constraint partial index হবে (`WHERE deleted_at IS NULL`), নইলে archive করা record নাম/কোড আটকে রাখবে।
-   Tenant-composite foreign key: child table-এর `(school_id, parent_id)` parent-এর `(school_id, id)`-কে reference করবে, যাতে cross-school relation database স্তরেই অসম্ভব হয়।
-   Index: প্রতিটি school-scoped list query-র জন্য `school_id` দিয়ে শুরু হওয়া composite index (যেমন `(school_id, created_at, id)`); search-এর জন্য `pg_trgm` GIN index।
-   Status/enum ক্ষেত্র database enum বা check constraint দিয়ে সীমাবদ্ধ।
-   Concurrent edit (marks, attendance, settings) আটকাতে `version`/`updated_at`-ভিত্তিক optimistic locking; conflict হলে `409`।
-   Human-readable নম্বর (student ID, invoice/receipt number) `(school_id, number)` unique এবং transaction-safe পদ্ধতিতে তৈরি।
-   `audit_logs`-এ application role-এর শুধু `INSERT/SELECT`; PII কম রাখুন (পুরো record নয়, ID দিয়ে reference)।

------------------------------------------------------------------------

### 6.2 File upload, image optimization ও private storage requirements

#### কোন কোন জায়গায় ফাইল লাগবে

- শিক্ষার্থী/অভিভাবক: profile photo, admission documents ও প্রয়োজনীয় প্রমাণপত্র।
- শিক্ষক: profile photo ও প্রয়োজনীয় certificate/document।
- Notice: PDF বা অনুমোদিত document attachment।
- Exam/results: অনুমোদিত mark sheet বা report attachment, যদি প্রয়োজন হয়।
- প্রতিটি upload-এর ক্ষেত্রে feature permission, file ownership এবং school tenant যাচাই বাধ্যতামূলক।

#### Frontend image compression

1. File picker/dropzone-এ accepted type, max size, image preview, upload progress, cancel/retry এবং accessible error দেখাতে হবে।
2. ছবি upload-এর আগে browser-এ `browser-image-compression` বা সমতুল্য maintained library ব্যবহার করে resize/compress করতে হবে। বড় original image অকারণে API-তে পাঠানো যাবে না।
3. Profile photo-এর default target: longest edge সর্বোচ্চ 512 px, output WebP (প্রয়োজনে JPEG fallback), quality আনুমানিক 0.80–0.85; লক্ষ্য 100–300 KB, তবে target-এর জন্য ছবিকে unreadable করা যাবে না।
4. Document-এর ছবি: longest edge সাধারণত 1600–2000 px, quality আনুমানিক 0.82–0.88; লক্ষ্য প্রায় 300–800 KB, কিন্তু লেখা/সিল/স্বাক্ষর অস্পষ্ট হলে বেশি quality বা dimension রাখতে হবে। এটি soft target, hard guarantee নয়।
5. Original image-এর orientation ঠিক করে preview দেখাতে হবে। Transparency প্রয়োজন হলে WebP/PNG বজায় রাখতে হবে; অন্যথায় WebP অগ্রাধিকার। Unsupported format হলে স্পষ্ট error দেখাতে হবে।
6. Compression-এর পর file size আগের চেয়ে বড় হলে বা visual quality কমে গেলে fallback/quality adjustment করতে হবে। Client-side compression ব্যর্থ হলেও server validation এড়িয়ে যাওয়া যাবে না।

#### Backend image processing (authoritative)

1. Backend-এ `sharp` বা সমতুল্য maintained image library দিয়ে upload stream/buffer decode করে প্রকৃত format যাচাই করতে হবে; শুধু filename বা request MIME বিশ্বাস করা যাবে না।
2. Backend-এ image dimension, pixel count ও file-size limit enforce করতে হবে; decompression-bomb/অস্বাভাবিক dimension reject করতে হবে।
3. Orientation normalize, EXIF/GPS metadata strip, resize এবং WebP/JPEG optimize করতে হবে। Server-processed file-ই storage-এ canonical file হিসেবে যাবে; frontend-processed file-ও backend-এ যাচাই/প্রয়োজনে পুনরায় optimize হবে।
4. একই image বারবার অপ্রয়োজনীয়ভাবে lossy-compress করা এড়াতে হবে। Backend আগে decode করে final output তৈরি করবে; quality/size target পূরণ না হলে bounded quality steps-এ adjust করবে।
5. Profile photo-এর জন্য original-এর বদলে optimized master এবং ছোট thumbnail (যেমন 96/256/512 px variant) রাখা যাবে; সব জায়গায় full-size image serve করা যাবে না। Document image-এর ক্ষেত্রে readability নষ্ট করে aggressive compression করা যাবে না। PDF/DOCX-কে image হিসেবে compress বা convert করা যাবে না।
6. Upload complete হওয়ার পর database-এ storage key, detected MIME, bytes, width/height (image হলে), checksum, uploader, `school_id`, linked entity/type, created timestamp এবং processing status সংরক্ষণ করতে হবে। Raw binary database-এ রাখার বদলে object/file storage ব্যবহার করতে হবে।
7. File write এবং metadata save ব্যর্থ হলে orphan file cleanup করতে হবে; delete flow-তে metadata/storage consistency বজায় রাখতে হবে।

#### Storage, validation ও privacy

- Storage abstraction তৈরি করতে হবে যাতে development-এ private local storage এবং production-এ private S3-compatible object storage (যেমন self-hosted MinIO বা নির্বাচিত provider) ব্যবহার করা যায়। Provider নির্দিষ্ট না হওয়া পর্যন্ত কোনো paid service বাধ্যতামূলক নয়।
- **ADR-013 নোট (rev. 2026-11-20):** MVP-তে কোনো বাইরের object storage নেই — ফাইল হোস্টের private ডিস্ক ফোল্ডারে (`STORAGE_DRIVER=local`); StorageDriver ইন্টারফেস থাকবে কিন্তু বাস্তবায়ন শুধু local; S3 ড্রাইভার MVP-র বাইরে।
- Storage bucket/directory private থাকবে। File key random/unguessable হবে; user-supplied filename path হিসেবে ব্যবহার করা যাবে না। Original display filename শুধু sanitized metadata হিসেবে রাখা যেতে পারে।
- Default allowlist: JPG/JPEG, PNG, WebP, PDF; DOCX কেবল প্রয়োজন হলে। SVG, HTML, script, executable ও archive default-এ নিষিদ্ধ।
- Default max upload size 5 MB; image processing-এর আগে image-এর compressed size ও decoded pixel/dimension limit আলাদাভাবে enforce করতে হবে। Limit environment/config দিয়ে পরিবর্তনযোগ্য হবে।
- Private file download/preview backend authorization বা short-lived signed URL দিয়ে হবে; signed URL ব্যবহার করলে মেয়াদ সংক্ষিপ্ত এবং tenant/permission যাচাইয়ের পরে তৈরি করতে হবে। Sensitive documents public `frontend/public`-এ রাখা যাবে না। (ADR-013 নোট: MVP-তে signed URL নেই — ডাউনলোড সবসময় authorised API stream-এ।)
- ফাইলের deletion, student record deletion, retention এবং backup policy লিখিত থাকতে হবে। Storage path সরাসরি API response-এ প্রকাশ না করে authorized download endpoint/URL দিতে হবে।
- Environment variables-এ storage endpoint, bucket, access key/secret থাকবে; `.env.example`-এ শুধু placeholder থাকবে। Secret frontend bundle বা Git-এ যাবে না।

#### Proposed API

- `POST /api/v1/files` — authenticated multipart upload; server-side permission/tenant check।
- `GET /api/v1/files/:id` — metadata, permission অনুযায়ী।
- `GET /api/v1/files/:id/download` — authorization-এর পরে private download/preview।
- `DELETE /api/v1/files/:id` — owner/authorized role হলে delete; audit event তৈরি।
- `POST /api/v1/students/:id/photo` এবং `POST /api/v1/teachers/:id/photo` — profile photo upload endpoint বা একই generic upload service-এ validated linking।

API response-এ storage secret/path নয়, file ID, safe display name, MIME, size, dimensions (image হলে), status এবং authorized preview/download URL দিতে হবে। Upload endpoint-এ `413` size exceeded, `415` unsupported media type, `422` invalid/corrupt file এবং `403` permission failure-এর consistent error response থাকবে।

#### অতিরিক্ত নিয়ম (review-এর পর যুক্ত)

-   Upload multipart parser streaming ও size limit সহ; limit অতিক্রম করলে পুরো body buffer করার আগেই `413`।
-   `file_assets.status`: `pending → processing → ready` অথবা `rejected/quarantined`; `ready` না হলে download/link করা যাবে না।
-   Response header: `Content-Type` শুধু server-detected MIME থেকে; `X-Content-Type-Options: nosniff`; document-এর জন্য `Content-Disposition: attachment` (অথবা sandboxed viewer); user-supplied filename কখনো path বা raw header-এ যাবে না।
-   PDF-এ magic bytes (`%PDF-`) যাচাই; embedded JavaScript/form action-এর ঝুঁকির কারণে অ্যাপের মূল origin-এ inline render না করে download বা sandboxed preview।
-   Signed URL ব্যবহার করলে TTL ছোট (প্রস্তাব: 60–300 সেকেন্ড), শুধু authorization-এর পরে তৈরি, এবং log-এ পুরো URL নয়। (ADR-013 নোট: MVP-তে signed URL নেই — ডাউনলোড সবসময় authorised API stream-এ।)
-   প্রতি স্কুলে storage quota (config) ও প্রতি user upload rate limit; quota শেষ হলে স্পষ্ট error।
-   Student/teacher record archive বা delete হলে সংশ্লিষ্ট ফাইল retention নিয়ম অনুযায়ী soft-delete → নির্ধারিত সময় পরে purge; orphan cleanup job নিয়মিত চলবে।
-   Duplicate শনাক্তে `checksum` (SHA-256) ব্যবহার করা যাবে, কিন্তু checksum-এর ভিত্তিতে অন্য স্কুলের ফাইল share করা যাবে না।

#### Acceptance criteria

- Frontend এবং backend উভয় জায়গায় compression/validation flow পরীক্ষা করা হবে; backend validation-ই authoritative।
- একই ছবি বড় dimension থেকে উল্লেখযোগ্যভাবে ছোট হবে এবং quality/readability acceptance check পাস করবে; exact compression ratio guaranteed নয়।
- EXIF/GPS metadata output image-এ থাকবে না; malicious/renamed file reject হবে।
- School A-এর user School B-এর file ID দিয়ে preview/download/delete করতে পারবে না।
- Unauthorized user private URL guess করে file access করতে পারবে না; expired signed URL (যদি ব্যবহৃত হয়) reject হবে। (ADR-013 নোট: MVP-তে signed URL নেই — ডাউনলোড সবসময় authorised API stream-এ।)
- Oversized, corrupt, unsupported, too-many-pixels এবং failed upload-এর UI/API states পরীক্ষা করা হবে।
- Upload/delete-এর পরে DB metadata ও storage consistency, orphan cleanup এবং audit trail পরীক্ষা করা হবে।

------------------------------------------------------------------------

## 7. Data table UX standard — Pagination, search, filter, sort

### 7.1 সব data table-এর common behaviour

যে module-এ record অনেক হতে পারে, সেখানে **server-side pagination**
বাধ্যতামূলক। Browser-এ সব record download করে client-side filter করা যাবে
না।

প্রতিটি paginated list-এ:

-   Default page size: 25 records
-   Options: 10, 25, 50, 100 (maximum 100)
-   Default sort: module অনুযায়ী নির্ধারিত; tie-breaker হিসেবে stable ID/created time
-   Search: debounce প্রায় 300–400ms; Enter চাপলে search করা যাবে; input trimmed, ন্যূনতম 2 ও সর্বোচ্চ 100 অক্ষর; `%`/`_` wildcard escape করতে হবে; case-insensitive search-এ `pg_trgm` index
-   Filter/sort/page/pageSize URL query parameters-এ sync হবে, যেখানে উপযুক্ত
-   Filter পরিবর্তনে page `1`-এ reset হবে
-   `page` সর্বোচ্চ page-এর বেশি হলে error নয়; খালি `items` ও সঠিক `totalPages` ফেরত দিন
-   API response-এ `items`, `page`, `pageSize`, `totalItems`, `totalPages` থাকবে
-   Loading skeleton, empty state, error state, retry এবং clear filters থাকতে হবে
-   Row actions-এ permission check; destructive action-এ confirmation
-   Table keyboard accessible হবে; status শুধু রং দিয়ে বোঝানো যাবে না
-   Mobile-এ responsive layout অথবা card/list fallback
-   Bulk action থাকলে selected record-এর tenant/permission server-এ পুনরায় যাচাই; একবারে selection-এর সর্বোচ্চ সীমা থাকবে (প্রস্তাব: 100)
-   Sort field server-side allowlist দিয়ে validate হবে; user input সরাসরি SQL order clause-এ যাবে না
-   Large export-এ limit, permission check এবং audit log থাকবে; প্রয়োজন হলে background job ব্যবহার

### 7.2 Module-by-module table specification

| Module | List mode | Search | Filters | Sort | Row/action & validation |
|---|---|---|---|---|---|
| **Student Management** | Server-side pagination | Student ID, নাম, guardian name/phone, প্রয়োজনে email | Academic year, class, section, active/inactive status, admission status | Name, student ID, admission date, class | View, edit, enrollment history; duplicate student ID policy; অন্য tenant-এর record নয় |
| **Teacher Management** | Server-side pagination | নাম, employee ID, email/phone | Status, assigned class, subject, joining date range | Name, employee ID, joining date | View/edit, assignments; role অনুযায়ী field access |
| **Admission & Academic Year Promotion** | Server-side pagination | Applicant/student ID, নাম, guardian contact | Admission status, target academic year, class/section, previous year/class | Application/admission date, name, status | Verify record, approve/reject, promote; preview + confirmation; duplicate/conflict validation; previous enrollment history preserve |
| **Attendance Records** | Server-side pagination; session-wise | Student ID/name | Date/date range, academic year, class, section, attendance status, subject/session | Date, class, student name | View/edit only if permitted; lock/finalize session policy; duplicate attendance blocked; edits audited |
| **Fees & Payments** | Server-side pagination | Student ID/name, invoice/reference/receipt number | Academic year, class, fee type, payment status, due/paid date range, verified/unverified | Due date, payment date, amount, status | View invoice, record payment, verify/reject, allocate/reconcile; amount ও outstanding balance server-computed; audit required |
| **Exams & Results** | Server-side pagination for exams, marks ও student result lists | Exam name/ID, student ID/name | Academic year, class, section, subject, exam status, result publication status | Exam date, name, status, marks/grade | Enter/edit marks, validate maximum marks, calculate grade server-side, preview/publish; published results-এ controlled correction workflow |
| **Reports** | Paginated report history বা summary dashboard | Report name/ID, student/reference (যেখানে প্রযোজ্য) | Date range, academic year, class/section, report type, payment/attendance status | Period, generated date, report name | Generate, view, export CSV; PDF শুধু প্রয়োজনে; permission-scoped export, row limit/background job, export audit |
| **Class, Section, Subject** | সাধারণ তালিকা; count ছোট হলে pagination optional | Class/section/subject name/code | Academic year, status, class relationship | Name, sort order, created date | Create/edit/activate/deactivate; referenced records থাকলে hard delete নয় |
| **User & Role Management** | Server-side pagination | Name, email, user ID | Role, membership, active/suspended, email verified | Name, created date, last login (if tracked) | Invite/activate/suspend, assign role; self-escalation নিষিদ্ধ; high-risk role change-এ re-authentication/confirmation ও audit |

### 7.3 Module-specific implementation notes

#### Student Management

-   Student profile এবং enrollment history আলাদা model/section।
-   Search school-scoped হবে; exact student ID match-কে priority দেওয়া
    যেতে পারে।
-   List response-এ প্রয়োজনীয় fields-ই ফেরত দিন; sensitive guardian data
    অপ্রয়োজনে নয়।
-   Edit form-এ field-level validation ও server error display থাকতে হবে।
-   Archive/deactivate করলে historical fee, attendance ও result নষ্ট করা
    যাবে না।
-   Student ID স্কুল-ভিত্তিক unique (`(school_id, student_code)`); স্কুল-কনফিগারযোগ্য auto-generate ফরম্যাট (যেমন `YYYY-NNNN`) থাকতে পারে (D-9); ম্যানুয়াল override অনুমোদিত হলে duplicate check।
-   সম্ভাব্য duplicate (একই নাম + জন্মতারিখ + guardian phone) শনাক্ত হলে warning দিন; hard block নয়, কিন্তু user-কে নিশ্চিত করতে হবে।
-   Optional (`P8-11` (`docs/06_Plan.md`)): CSV bulk import — upload → row-wise validation preview → confirm; row limit ও audit সহ।

#### Teacher Management

-   Teacher profile ও login user account আলাদা concept হতে পারে; link
    relation স্পষ্ট রাখতে হবে।
-   Teacher assignments থেকে class/subject access নির্ধারণ করুন।
-   Teacher deactivation-এ historical attendance/result রেখে assignment
    বন্ধ করুন।

#### Admission & Academic Year Promotion

-   Admission workflow status:
    `draft → submitted → under_review → approved/rejected` (স্কুলের প্রয়োজন
    অনুযায়ী কমানো যাবে)।
-   Promotion শুরু করার আগে target academic year, target class/section এবং
    eligibility preview দেখান।
-   Promotion transaction-এর মধ্যে হবে; failure হলে আংশিক promotion নয়।
-   আগের enrollment `completed/promoted` status পাবে; নতুন academic
    year-এর জন্য নতুন enrollment তৈরি হবে।
-   Repeated promotion request idempotent হতে হবে অথবা duplicate আটকাতে
    হবে।
-   একাধিক শিক্ষার্থীর bulk promotion-এ preview, per-student validation
    result এবং confirmation চাই।

#### Attendance

-   Attendance session-এর date, class, section, subject/period (প্রযোজ্য
    হলে), created by এবং status থাকবে।
-   Status-এর controlled enum: `present`, `absent`, `late`, `excused`
    (স্কুল policy অনুযায়ী)।
-   একই session-এ একজন student-এর একটির বেশি attendance record নয়।
-   Attendance percentage server-side গণনা করুন; cancelled session
    denominator-এ অন্তর্ভুক্ত হবে কি না policy-তে লিখুন।
-   Finalize-এর পর teacher edit নিষিদ্ধ অথবা স্কুল-কনফিগারযোগ্য edit window (যেমন 24 ঘণ্টা) পর্যন্ত সীমিত (D-5); window-র পরে শুধু School Admin, কারণসহ ও audit সহ।
-   একই class/section/date/period-এ দ্বিতীয় session তৈরি unique constraint দিয়ে আটকানো।
-   Bulk entry-তে "সবাইকে present করুন, তারপর ব্যতিক্রম বদলান" shortcut এবং উপস্থিত/অনুপস্থিতের live summary।

#### Fees & Payments

-   Invoice/charge, payment transaction এবং payment allocation আলাদা
    রাখুন।
-   Partial payment, overpayment policy, discount/waiver এবং
    refund/reversal নিয়ম স্পষ্ট করুন।
-   Outstanding balance backend-এ হিসাব হবে; client পাঠানো balance
    বিশ্বাস করা যাবে না।
-   Payment record edit/delete করার বদলে void/reversal workflow এবং
    audit log ব্যবহার করুন।
-   MVP-তে manual cash/bank/mobile payment record এবং authorized
    verification যথেষ্ট; online gateway integration পরের phase হতে পারে।
-   Invoice/receipt number স্কুল-ভিত্তিক ধারাবাহিক ও unique; payment সফল হলে printable receipt (HTML print/PDF) তৈরির সুযোগ।
-   Payment create, invoice generation ও promotion execute-এ `Idempotency-Key` header বাধ্যতামূলক; একই key + একই payload → আগের response, ভিন্ন payload → `409`।
-   Payment record করা ও verify করা আলাদা permission; একই ব্যক্তি নিজের record করা payment verify করতে পারবে না (D-6)।
-   Currency স্কুল-সেটিং (D-3); মুদ্রা-চিহ্ন ও number format locale অনুযায়ী।

#### Exams & Results

-   Maximum marks, obtained marks, absent/withheld status, grade scale
    এবং rounding policy নির্দিষ্ট করুন।
-   Obtained marks maximum-এর বেশি হতে পারবে না; authorized exception
    থাকলে documented workflow।
-   Result publication-এর আগে preview/validation; publish-এর পর পরিবর্তনে
    reason, actor ও timestamp log।
-   Result calculation একই input-এ deterministic হতে হবে।
-   Grade scale ও pass mark স্কুল-সেটিং/`grading_scales`-এ; scale পরিবর্তনে ইতিমধ্যে published result নিজে নিজে পুনরায় গণনা হবে না (snapshot রাখুন বা scale version করুন)।
-   Marks entry-তে keyboard-friendly grid (Tab/Enter দিয়ে পরের cell) এবং unsaved-changes সতর্কতা।

#### Reports

-   Report generation-এ tenant, role, date range এবং row limit যাচাই
    করুন।
-   CSV export-এর cell formula injection ঝুঁকি কমাতে formula-leading
    values sanitize করুন।
-   Export endpoint-এ sensitive data access audit করুন।
-   Report summary-তে total count/amount এবং detail rows-এর হিসাব
    consistent হতে হবে।
-   Reports MVP: student list, attendance summary, fee
    collection/outstanding, exam results summary।
-   CSV formula-injection: যে cell `=`, `+`, `-`, `@`, tab বা carriage return দিয়ে শুরু হয় তার আগে `'` যোগ করুন।
-   CSV UTF-8 BOM সহ তৈরি করুন, যাতে Excel-এ বাংলা লেখা ঠিকভাবে দেখায়; সঠিক `Content-Type` ও `Content-Disposition: attachment` header দিন।
-   Export-এ সংখ্যা/তারিখ locale-নিরপেক্ষ (ISO 8601, দশমিক বিন্দু) রাখুন; display format শুধু UI-তে।

#### Class, Section, Subject

-   School-scoped unique code/name policy।
-   Existing attendance/enrollment/result referenced থাকলে hard delete
    নয়; deactivate/archive।
-   Class/section/subject list সাধারণত ছোট, তবে record বৃদ্ধির সম্ভাবনা
    থাকলে একই pagination contract রাখা যায়।

#### User & Role Management

-   User ও school membership আলাদা রাখুন, যাতে একই user ভবিষ্যতে একাধিক
    school-এ membership পেতে পারে—যদি product policy তা অনুমোদন করে।
-   School Admin নিজের privilege বাড়াতে পারবে না এবং platform role
    assign করতে পারবে না।
-   Role change, suspension, invitation এবং membership removal audit
    হবে।
-   Suspended user-এর active sessions revoke করুন।
-   Invitation token hashed, single-use, মেয়াদ সর্বোচ্চ 72 ঘণ্টা; resend করলে পুরোনোটি invalid।
-   স্কুলের শেষ active School Admin-কে demote/suspend/remove করা যাবে না।
-   User নিজেকে suspend করতে বা নিজের role পরিবর্তন করতে পারবে না।

------------------------------------------------------------------------

### 7.4 Infinite Scrolling — কোথায় ব্যবহার হবে এবং কীভাবে তৈরি হবে

**নীতি:** Infinite Scrolling সব Management Table-এর বিকল্প নয়। Student, Teacher, Admission/Promotion, Attendance, Fees/Payments, Exams/Results, Reports এবং User/Role Management-এর মূল operational table-এ server-side pagination থাকবে, কারণ এসব জায়গায় নির্দিষ্ট রেকর্ড খোঁজা, পেজে যাওয়া, ফিল্টার করা, যাচাই ও bulk action করা গুরুত্বপূর্ণ। Infinite Scrolling ব্যবহার হবে ধারাবাহিক feed বা recent activity-তে, যেখানে ব্যবহারকারী সাধারণত পরের আইটেমগুলো দেখতে নিচে স্ক্রল করেন।

#### কোথায় Infinite Scrolling থাকবে
- **Notice / Activity Feed:** নতুন নোটিশ বা activity ক্রমানুসারে লোড হবে; role, class ও school audience permission enforce করতে হবে।
- **Audit Log / Recent Activities:** পুরোনো log scroll করে দেখা যাবে; filter ও search থাকলে সেগুলো server-side হবে এবং user-এর অনুমতি অনুযায়ী সীমাবদ্ধ থাকবে।
- **Dashboard Recent Activity:** dashboard-এ প্রথমে সীমিত সাম্প্রতিক item দেখাবে; “আরও দেখুন” বা scroll করলে পরবর্তী batch লোড হবে। Dashboard-এর summary cards pagination-এর বদলে aggregate API ব্যবহার করবে।

#### Frontend implementation requirements
- Next.js + TypeScript frontend-এ TanStack Query-এর `useInfiniteQuery` ব্যবহার করা যেতে পারে।
- Intersection Observer বা accessible “Load more” button দিয়ে পরবর্তী batch লোড করা হবে। Intersection Observer ব্যর্থ/বন্ধ থাকলেও “Load more” button ব্যবহারযোগ্য থাকতে হবে।
- প্রথম load, next-page loading, no-more-items, empty state, error এবং retry state থাকতে হবে।
- একই item একাধিকবার দেখানো যাবে না; list key হিসেবে stable record ID ব্যবহার করতে হবে।
- Filter/search পরিবর্তিত হলে পুরোনো query-এর pages clear/reset করে নতুন query শুরু করতে হবে।
- Scroll অবস্থান ও keyboard/screen-reader usability বিবেচনা করতে হবে; নতুন item যোগ হলে focus অকারণে সরানো যাবে না।
- একটি নির্দিষ্ট feed-এ অনির্দিষ্ট পরিমাণ record memory-তে জমতে দেওয়া যাবে না; প্রয়োজন হলে পুরোনো DOM item virtualize/window করতে হবে।
- Infinite scrolling-এর জন্য frontend-এ সব record preload করা নিষিদ্ধ।

#### Backend/API requirements
- Feed endpoint cursor-based pagination সমর্থন করবে; উদাহরণ: `GET /api/v1/notices/feed?limit=20&cursor=<opaque-cursor>`।
- Default batch size 20 এবং maximum 50 রাখা যেতে পারে; server-side maximum বাধ্যতামূলক।
- Response-এ `items` এবং `nextCursor` থাকবে; আর কোনো item না থাকলে `nextCursor: null`। Cursor opaque হবে এবং client সেটি তৈরি/পরিবর্তন করবে না।
- Sorting deterministic হবে, যেমন `createdAt DESC, id DESC`, যাতে একই timestamp থাকলেও item skip/duplicate না হয়।
- Query-তে active school/tenant, role, membership ও notice audience authorization server-side enforce করতে হবে। Client থেকে আসা `school_id`-এর ওপর একা নির্ভর করা যাবে না।
- Cursor/filter parameters validate করতে হবে; যথাযথ composite index তৈরি করতে হবে।
- Search/filter থাকলে cursor-এর সঙ্গে একই filter context বজায় রাখতে হবে। Sensitive audit logs-এর access ও export audit করতে হবে।
-   Cursor-এ শেষ item-এর sort key (`createdAt`, `id`) থাকবে; এটি base64url encode ও HMAC দিয়ে signed হবে, যাতে tamper শনাক্ত করা যায়; অবৈধ cursor-এ `400`।
-   Notice-এর unread/read অবস্থা দরকার হলে (optional) আলাদা read-receipt table ব্যবহার করুন; এটি feed ordering বদলাবে না।

#### Pagination বনাম Infinite Scrolling — acceptance checks
- মূল management tables page number, page size, search, filter ও sort সমর্থন করবে।
- Feed-এর পরবর্তী batch scroll বা “Load more” action-এ লোড হবে; page reload না করেও আগের items থাকবে।
- Last page-এর পরে আর অপ্রয়োজনীয় API request হবে না।
- দ্রুত একাধিক scroll event হলেও একই cursor-এর duplicate request/duplicate items নিয়ন্ত্রণ করতে হবে।
- Feed API-তে cross-tenant record, unauthorized notice বা unauthorized audit log কখনো ফেরত আসবে না।
- Network failure হলে retry সম্ভব হবে এবং আগে লোড হওয়া items হারাবে না।
- Empty feed ও `nextCursor: null` অবস্থায় loader থেমে যাবে।

## 8. API contract

### 8.1 Standard route format

API prefix: `/api/v1`

উদাহরণ (সব path `/api/v1` prefix সহ):

| Group | Endpoints |
|---|---|
| Auth | `POST /auth/register`, `POST /auth/verify-email`, `POST /auth/resend-verification`, `POST /auth/login`, `GET /auth/google`, `GET /auth/google/callback`, `POST /auth/logout`, `POST /auth/forgot-password`, `POST /auth/reset-password`, `GET /auth/me`, `GET /auth/csrf`, `GET /auth/sessions`, `DELETE /auth/sessions/:id` |
| Students | `GET /students`, `GET /students/:id`, `POST /students`, `PATCH /students/:id`, `GET /students/:id/enrollments` |
| Teachers | `GET /teachers`, `GET /teachers/:id`, `POST /teachers`, `PATCH /teachers/:id`, `GET /teachers/:id/assignments`, `POST /teachers/:id/assignments` |
| Admissions & promotion | `GET /admissions`, `POST /admissions`, `POST /admissions/:id/transition`, `POST /promotions/preview`, `POST /promotions/execute` |
| Attendance | `GET /attendance`, `POST /attendance/sessions`, `PUT /attendance/sessions/:id/records`, `POST /attendance/sessions/:id/finalize`, `GET /attendance/summary` |
| Fees | `GET /fees/invoices`, `GET /fees/payments`, `POST /fees/payments`, `POST /fees/payments/:id/verify`, `POST /fees/payments/:id/reject`, `POST /fees/payments/:id/void` |
| Exams & results | `GET /exams`, `PUT /exams/:id/marks`, `POST /exams/:id/publish`, `GET /results` |
| Reports | `GET /reports/attendance`, `GET /reports/fees`, `GET /reports/results`, `POST /reports/exports`, `GET /reports/exports` |
| Notices & dashboard | `GET /notices`, `POST /notices`, `GET /notices/feed`, `GET /dashboard/summary`, `GET /dashboard/activity` |
| Users & school | `GET /users`, `POST /users/invitations`, `PATCH /users/:id/role`, `POST /users/:id/suspend`, `GET /schools/current`, `PATCH /schools/current`, `GET /schools/current/settings`, `PATCH /schools/current/settings` |
| Audit | `GET /audit-logs` (cursor feed + filter) |
| Platform | `GET /platform/schools`, `PATCH /platform/schools/:id/status`, `GET /platform/audit-logs` |
| Health | `GET /health/live`, `GET /health/ready` (`/api/v1`-এর বাইরে রাখা যায়) |

### 8.1.1 File upload routes

- `POST /api/v1/files` — multipart upload; authenticated, tenant-scoped and permission-checked.
- `GET /api/v1/files/:id` — safe metadata only.
- `GET /api/v1/files/:id/download` — authorized private preview/download.
- `DELETE /api/v1/files/:id` — authorized deletion plus audit event.
- `POST /api/v1/students/:id/photo` and `POST /api/v1/teachers/:id/photo` — profile-photo upload/linking.

Upload response-এ private storage key/secret ফেরত দেওয়া যাবে না।

### 8.2 Pagination query example

``` http
GET /api/v1/students?page=1&pageSize=25&search=rahim&academicYearId=...&classId=...&status=active&sortBy=name&sortOrder=asc
```

Example response:

``` json
{
  "data": {
    "items": [],
    "page": 1,
    "pageSize": 25,
    "totalItems": 0,
    "totalPages": 0
  },
  "meta": {
    "requestId": "server-generated-id"
  }
}
```

Single-resource response-ও একই envelope ব্যবহার করবে:

``` json
{
  "data": { "id": "uuid" },
  "meta": { "requestId": "server-generated-id" }
}
```

প্রতিটি response-এ `X-Request-Id` header থাকবে (client-supplied মান গ্রহণ করলে শুধু validate করে)।

### 8.3 Error response convention

``` json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Submitted data is invalid.",
    "fieldErrors": {
      "email": "Enter a valid email address."
    }
  },
  "meta": {
    "requestId": "server-generated-id"
  }
}
```

-   Production-এ stack trace ফেরত দেবেন না।
-   HTTP status convention (একবার সিদ্ধান্ত হয়ে সব endpoint-এ একই): `200/201` সফল; `400` malformed request; `401` unauthenticated; `403` authenticated কিন্তু permission নেই; `404` পাওয়া যায়নি বা cross-tenant; `409` conflict/duplicate/version mismatch; `413` size exceeded; `415` unsupported media type; `422` validation ব্যর্থ (`VALIDATION_ERROR`); `429` rate limit (`Retry-After` header সহ); `500` অপ্রত্যাশিত error।
-   Stable error `code` তালিকা (client এগুলোর ওপর নির্ভর করতে পারে): `VALIDATION_ERROR`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `EMAIL_NOT_VERIFIED`, `OTP_INVALID`, `OTP_EXPIRED`, `RATE_LIMITED`, `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`, `INTERNAL_ERROR`।
-   Pagination, filter ও sort-এর allowed fields OpenAPI-তে document করুন।
-   Duplicate submission-এর ঝুঁকিযুক্ত mutation (payment, promotion, invoice generation, publish) `Idempotency-Key` header সমর্থন করবে (দেখুন §7.3 Fees)।

------------------------------------------------------------------------

## 9. Frontend pages & UX requirements

### Public/auth pages

-   `/login`
-   `/register`
-   `/verify-email`
-   `/forgot-password`
-   `/reset-password`
-   Google sign-in flow
-   Clear verification/resend feedback
-   `/accept-invite`
-   `/select-school` (একাধিক স্কুলের member হলে)

### Platform pages

-   `/platform/schools`
-   `/platform/users`
-   `/platform/audit-logs`

### School application

-   `/app/dashboard`
-   `/app/students`
-   `/app/students/new`
-   `/app/students/[id]`
-   `/app/teachers`
-   `/app/admissions`
-   `/app/academic-years`
-   `/app/classes`
-   `/app/sections`
-   `/app/subjects`
-   `/app/attendance`
-   `/app/fees/invoices`
-   `/app/fees/payments`
-   `/app/exams`
-   `/app/results`
-   `/app/reports`
-   `/app/users`
-   `/app/settings`
-   `/app/teachers/new`, `/app/teachers/[id]`
-   `/app/promotions`
-   `/app/notices`
-   `/app/audit-logs`
-   `/app/profile` (password পরিবর্তন, active session তালিকা)
-   `/403`, `/404` ও global error page

### UI standards

-   Sidebar/menu role permission অনুযায়ী দেখাতে হবে, কিন্তু API
    authorization আলাদাভাবে enforce করতে হবে।
-   Common reusable components: `DataTable`, `Pagination`,
    `SearchInput`, `FilterBar`, `StatusBadge`, `ConfirmDialog`,
    `FormField`, `EmptyState`, `ErrorState`, `LoadingSkeleton`,
    `DateRangePicker`।
-   Table page state URL-এ রাখা হলে refresh/back navigation-এ state বজায়
    থাকবে।
-   Form submit চলাকালে duplicate submit বন্ধ করুন।
-   Validation message field-এর কাছে দেখান; server-side error
    user-friendly ভাষায় দেখান।
-   Confirmation dialog-এ action ও affected record পরিষ্কারভাবে উল্লেখ
    করুন।
-   Accessibility: semantic HTML, label, keyboard navigation, focus
    states, contrast।
-   Sensitive values browser console বা analytics event-এ পাঠাবেন না।
-   UI string i18n-ready (hard-coded নয়); বাংলা glyph সমর্থিত web font এবং locale-aware তারিখ/সংখ্যা/মুদ্রা format (D-3)।
-   Unsaved changes থাকলে navigation-এ সতর্কতা; mutation সফল/ব্যর্থ হলে accessible toast/inline message।
-   Print-friendly stylesheet (receipt, result sheet, attendance sheet)।

------------------------------------------------------------------------

## 10. Development plan — ছোট ছোট task ও milestone

প্রতিটি task-এর জন্য developer issue-তে `Task ID`, scope, dependency,
acceptance criteria ও test উল্লেখ করবে। প্রতিটি milestone merge করার আগে
review করতে হবে।

### Phase 0 — Project setup

-   [ ] `P0-01`: Git repository ও branch strategy তৈরি।
-   [ ] `P0-02`: `frontend/` ও `backend/` আলাদা app initialize।
-   [ ] `P0-03`: TypeScript, ESLint, Prettier, editor config setup।
-   [ ] `P0-04`: `.gitignore` ও safe `.env.example` তৈরি।
-   [ ] `P0-05`: Frontend/backend README এবং root README তৈরি।
-   [ ] `P0-06`: CI-তে lint + typecheck + test command যোগ।
-   [ ] `P0-07`: `docker-compose.yml` (PostgreSQL, Mailpit; MinIO নেই — ADR-013) — শুধু local development।
-   [ ] `P0-08`: pre-commit hook (lint-staged + secret scan) এবং `.nvmrc`/`engines` pin।
-   **Done when:** clean clone থেকে documented command-এ app run এবং
    checks pass করে।

### Phase 1 — Database foundation

-   [ ] `P1-01`: PostgreSQL local/dev database setup।
-   [ ] `P1-02`: Prisma initialize ও initial migration।
-   [ ] `P1-03`: `schools`, `users`, `school_memberships` model।
-   [ ] `P1-04`: Academic year/class/section/subject models।
-   [ ] `P1-05`: School-scoped unique constraints ও indexes।
-   [ ] `P1-06`: Seed script—শুধু development/test sample data।
-   [ ] `P1-07`: `docs/DATABASE.md`-এ ERD/relations document।
-   **Done when:** migration fresh database-এ কাজ করে এবং cross-school
    relation আটকানো যায়।

### Phase 2 — Auth & security base

-   [ ] `P2-01`: Register + server-side validation।
-   [ ] `P2-02`: Secure password hashing।
-   [ ] `P2-03`: SMTP mail service interface এবং test mode।
-   [ ] `P2-04`: OTP create/hash/expiry/attempt/resend policy।
-   [ ] `P2-05`: Email verification endpoint ও UI।
-   [ ] `P2-06`: Email/password login ও logout।
-   [ ] `P2-07`: Google OAuth/OIDC login।
-   [ ] `P2-08`: Forgot/reset password flow।
-   [ ] `P2-09`: Secure session cookie, CSRF/Origin strategy, CORS
    allowlist।
-   [ ] `P2-10`: Auth rate limit ও audit events।
-   [ ] `P2-11`: Auth integration tests ও abuse cases।
-   [ ] `P2-12`: Session store (`auth_sessions`-এ hashed token), revoke-on-password-change ও active session list API।
-   [ ] `P2-13`: Platform Super Admin bootstrap CLI (`admin:create`) ও (প্রস্তাবিত) TOTP।
-   **Done when:** OTP শুধু email verify করে; passwordless OTP login নেই;
    session এবং auth tests pass করে।

### Phase 3 — Tenant, role & user management

-   [ ] `P3-01`: School create/setup flow।
-   [ ] `P3-02`: Membership ও active school context।
-   [ ] `P3-03`: Authentication middleware।
-   [ ] `P3-04`: Tenant context middleware/service।
-   [ ] `P3-05`: Permission middleware/helper।
-   [ ] `P3-06`: User list pagination/search/filter।
-   [ ] `P3-07`: Role assignment/suspend/reactivate।
-   [ ] `P3-08`: Audit log for role/user actions।
-   [ ] `P3-09`: Tenant-isolation integration tests।
-   [ ] `P3-10`: User invitation flow (hashed expiring token, accept-invite UI)।
-   [ ] `P3-11`: Active school selection/switcher ও suspended-school enforcement।
-   [ ] `P3-12`: Tenant-scoped data-access layer (Prisma extension/RLS মূল্যায়ন) এবং `school_id`-বিহীন query ধরার test।
-   **Done when:** এক স্কুল অন্য স্কুলের কোনো record access করতে পারে না এবং
    role checks backend-এ enforce হয়।

### Phase 3A — File storage backend

-   [ ] `P3A-01`: Storage abstraction (শুধু local private driver — ADR-013, S3 MVP-র বাইরে)।
-   [ ] `P3A-02`: `file_assets` model ও upload endpoint (streaming, size/MIME/magic-byte validation)।
-   [ ] `P3A-03`: `sharp` image pipeline: decode, orientation, EXIF strip, resize, WebP/JPEG optimize, thumbnail।
-   [ ] `P3A-04`: Authorized download/preview, delete, orphan cleanup job ও audit events।
-   [ ] `P3A-05`: Student/teacher profile-photo linking endpoint।
-   **Done when:** অন্য স্কুলের ফাইল access/delete করা যায় না; EXIF থাকে না; corrupt/oversized ফাইল সঠিক error পায়।

### Phase 4 — Academic setup

-   [ ] `P4-01`: Academic year CRUD।
-   [ ] `P4-02`: Class CRUD।
-   [ ] `P4-03`: Section CRUD।
-   [ ] `P4-04`: Subject CRUD।
-   [ ] `P4-05`: Active/inactive ও referenced-record protection।
-   [ ] `P4-06`: Frontend forms ও small-list views।
-   **Done when:** স্কুল তার academic structure তৈরি করতে পারে; invalid
    delete blocked হয়।

### Phase 5 — Student, teacher & admission

-   [ ] `P5-01`: Student create/list/detail/update API।
-   [ ] `P5-02`: Student table pagination/search/filter/sort।
-   [ ] `P5-03`: Guardian relation ও validation।
-   [ ] `P5-04`: Enrollment history model/API।
-   [ ] `P5-05`: Teacher profile CRUD।
-   [ ] `P5-06`: Teacher assignments।
-   [ ] `P5-07`: Admission status workflow।
-   [ ] `P5-08`: Academic year promotion preview।
-   [ ] `P5-09`: Transactional promotion execution ও duplicate
    prevention।
-   [ ] `P5-10`: Student/teacher/admission tests।
-   [ ] `P8-11` (`docs/06_Plan.md`) (optional): Student CSV bulk import — validation preview ও confirm।
-   **Done when:** history বজায় থাকে, promotion repeat করলে duplicate
    enrollment তৈরি হয় না এবং list controls server-side কাজ করে।

### Phase 6 — Attendance

-   [ ] `P6-01`: Attendance session model/API।
-   [ ] `P6-02`: Session create/update/finalize workflow।
-   [ ] `P6-03`: Student attendance bulk entry endpoint।
-   [ ] `P6-04`: Duplicate attendance database constraint।
-   [ ] `P6-05`: Records table pagination/date/class/status filters।
-   [ ] `P6-06`: Attendance summary API।
-   [ ] `P6-07`: Teacher assignment authorization tests।
-   **Done when:** authorized teacher নিজের assigned scope-এ attendance
    নিতে পারে এবং duplicate record হয় না।

### Phase 7 — Fees & payments

-   [ ] `P7-01`: Fee type setup।
-   [ ] `P7-02`: Invoice generation/manual creation।
-   [ ] `P7-03`: Payment record create।
-   [ ] `P7-04`: Payment verification/rejection workflow।
-   [ ] `P7-05`: Partial payment/allocation ও outstanding calculation।
-   [ ] `P7-06`: Payment reconciliation list/filter/sort।
-   [ ] `P7-07`: Payment action audit log।
-   [ ] `P7-08`: Finance permissions & tests।
-   [ ] `P7-09`: Invoice/receipt number sequence ও printable receipt।
-   [ ] `P7-10`: `Idempotency-Key` middleware (payment, invoice generation ও promotion-এ পুনর্ব্যবহারযোগ্য)।
-   **Done when:** outstanding balance server-computed, verified payment
    traceable এবং finance actions audit হয়।

### Phase 8 — Exams & results

-   [ ] `P8-01`: Exam CRUD ও academic scope।
-   [ ] `P8-02`: Exam subject/maximum marks setup।
-   [ ] `P8-03`: Marks entry/import validation (CSV import optional)।
-   [ ] `P8-04`: Grade calculation service।
-   [ ] `P8-05`: Result list pagination/search/filter।
-   [ ] `P8-06`: Result preview ও publish workflow।
-   [ ] `P8-07`: Published result correction audit।
-   [ ] `P8-08`: Exam/result permission & calculation tests।
-   **Done when:** invalid marks reject হয়, grade server-side calculate
    হয় এবং publication workflow audit হয়।

### Phase 8A — Notices, dashboard & audit log viewer

-   [ ] `P8A-01`: Notice CRUD, audience targeting (role/class) ও publish workflow।
-   [ ] `P8A-02`: `GET /notices/feed` cursor API (`limit`, `nextCursor`, audience authorization)।
-   [ ] `P8A-03`: Dashboard summary aggregate API ও recent-activity feed API।
-   [ ] `P8A-04`: Audit log viewer API (filter, cursor, permission scope, access audit)।
-   [ ] `P8A-05`: Notice attachment (file upload integration)।
-   **Done when:** feed শুধু অনুমোদিত audience-কে item দেয়; cursor stable (duplicate/skip নেই); cross-tenant leak নেই।

### Phase 9 — Reports & exports

-   [ ] `P9-01`: Student list report।
-   [ ] `P9-02`: Attendance summary report।
-   [ ] `P9-03`: Fee collection/outstanding report।
-   [ ] `P9-04`: Exam result summary report।
-   [ ] `P9-05`: Date range ও academic filters।
-   [ ] `P9-06`: CSV export with formula-injection mitigation।
-   [ ] `P9-07`: Export permission, row limit ও audit log।
-   [ ] `P9-08`: CSV UTF-8 BOM (বাংলা), formula-injection ও locale-নিরপেক্ষ number/date unit tests।
-   **Done when:** report totals detail data-র সঙ্গে মেলে এবং
    unauthorized export blocked হয়।

### Phase 10 — Frontend polish & integration

-   [ ] `P10-01`: Shared layout, sidebar, top navigation।
-   [ ] `P10-02`: Reusable DataTable/pagination/filter components।
-   [ ] `P10-03`: Loading/empty/error/retry states সব module-এ।
-   [ ] `P10-04`: Responsive/mobile layout।
-   [ ] `P10-05`: Form validation ও confirmation dialogs।
-   [ ] `P10-06`: URL query state & browser navigation।
-   [ ] `P10-07`: Accessibility and keyboard check।
-   [ ] `P10-08`: Notice/Activity Feed এবং Dashboard Recent Activity-তে cursor-based Infinite Scrolling (`useInfiniteQuery`) তৈরি।
-   [ ] `P10-09`: Infinite Scrolling-এর loading/empty/error/retry/end-of-feed, duplicate prevention এবং tenant-permission tests।
-   [ ] `P10-10`: Reusable file upload UI: preview, progress, cancel/retry, size/type errors ও accessible states।
-   [ ] `P10-11`: Frontend image resize/compression; profile-photo thumbnail এবং document-image readability checks।
-   [ ] `P10-12`: i18n setup (বাংলা/ইংরেজি), Bangla font, locale-aware date/number/currency।
-   [ ] `P10-13`: 403/404/global error pages, unsaved-changes guard ও print stylesheet।
-   [ ] `P10-14`: Automated accessibility check (`axe-core`) CI-তে।
-   **Done when:** প্রতিটি feature end-to-end API-এর সঙ্গে কাজ করে; mock-only UI নেই; feed-এর Infinite Scrolling এবং operational table-এর Pagination specification অনুযায়ী কাজ করে।

### Phase 11 — QA, security & release

-   [ ] `P11-01`: Unit tests।
-   [ ] `P11-02`: API integration tests।
-   [ ] `P11-03`: Playwright critical user journeys।
-   [ ] `P11-04`: Cross-tenant IDOR tests।
-   [ ] `P11-05`: Role/permission matrix tests।
-   [ ] `P11-06`: OTP expiry, brute-force, resend tests।
-   [ ] `P11-07`: Dependency audit and secret scan।
-   [ ] `P11-08`: Production env, HTTPS, CORS, cookie checks।
-   [ ] `P11-09`: Backup and restore rehearsal।
-   [ ] `P11-10`: Staging UAT and release checklist।
-   [ ] `P11-11`: File upload security tests: MIME/signature, size/dimensions, tenant isolation, private download, cleanup and image metadata stripping।
-   [ ] `P11-12`: OWASP ZAP baseline scan (staging) ও container/dependency scan (Trivy)।
-   [ ] `P11-13`: Basic load/smoke test (যেমন k6) — list endpoint ও login-এ।
-   [ ] `P11-14`: Idempotency, segregation-of-duties ও session-revocation tests।
-   **Done when:** critical tests pass, known blockers resolved, backup
    restore verified, and deployment runbook exists.

------------------------------------------------------------------------

## 11. Required tests & acceptance criteria by module

| Module | Minimum acceptance criteria |
|---|---|
| Auth | Invalid credentials-এ safe error; unverified email state সঠিক; OTP expiry/attempt/resend rules কাজ করে; Google login-এ state/nonce যাচাই; password reset token single-use |
| Tenant isolation | সব school-scoped CRUD/list/export endpoint server-derived tenant দিয়ে filter করে; cross-tenant test পাস (`404`) |
| Student | Search/filter/sort/page একসঙ্গে কাজ করে; detail/update tenant ও role মানে; enrollment history বজায় থাকে |
| Teacher | Assignments teacher-এর access সীমিত করে; pagination metadata সঠিক |
| Promotion | Preview-এ target placement দেখায়; transactional operation; duplicate retry নিরাপদ; আগের enrollment retained |
| Attendance | Date/class/status filter কাজ করে; duplicate student/session blocked; finalize-পরবর্তী edit নিয়ম মানে; edits audited |
| Fees | Payment allocation ও outstanding balance consistent; unauthorized verification blocked; self-verify blocked; reversal traceable; idempotent create |
| Exams/results | Marks validation; grade calculation deterministic; published changes audited |
| Reports | Date range ও filters consistently apply হয়; totals সঠিক; CSV export scoped, audited, formula-safe, UTF-8 BOM সহ |
| User/role | Self-escalation নেই; suspended sessions revoked; role changes logged; শেষ School Admin রক্ষিত |
| Files | MIME/signature ও size/pixel limit; EXIF stripped; cross-tenant download blocked; orphan cleanup; audit event |
| Notices/feed | Audience authorization সঠিক; cursor-এ duplicate/skip নেই; `nextCursor: null`-এ loader থামে; retry-তে আগের item হারায় না |
| Dashboard/Audit | Summary aggregate server-side; audit log শুধু অনুমোদিত scope-এ; log access/export নিজেই audited |
| Security | Rate limit, secure cookies, CORS, CSRF/Origin policy, headers ও secret handling verified |

------------------------------------------------------------------------

## 12. API list endpoint conventions

List endpoints should consistently support only the filters relevant to their domain:

-   `page`: default `1`, minimum `1`
-   `pageSize`: default `25`, allowed `10, 25, 50, 100`
-   `search`: trimmed, length-limited (2–100 অক্ষর), LIKE wildcard escaped
-   `sortBy`: allowlisted field only
-   `sortOrder`: `asc` or `desc`
-   Module filters: validated IDs/enums/dates
-   Date ranges: invalid range reject করুন এবং boundary সংজ্ঞায়িত করুন (প্রস্তাব: calendar date-এ `from` ও `to` উভয় inclusive; timestamp-এ `to` দিনের শেষ পর্যন্ত, অর্থাৎ পরের দিনের শুরুর আগে)
-   Response: `items`, `page`, `pageSize`, `totalItems`, `totalPages`
-   অজানা query parameter চুপচাপ উপেক্ষা না করে `422` দিন (typo ধরা পড়ে) — অথবা একটি নীতি ঠিক করে সর্বত্র একই রাখুন
-   Internal database error message প্রকাশ করবেন না

If offset pagination becomes slow at very large scale, evaluate cursor
pagination for event/history feeds. For MVP admin tables, page-based
pagination is acceptable with indexes and bounded page size.

------------------------------------------------------------------------

## 13. Observability, backup & operations

-   Structured logs should include request ID, route, status, duration
    and actor/tenant identifiers when safe.
-   Never log passwords, OTPs, cookie values, auth headers, or
    unnecessary student/guardian data.
-   Health endpoints: liveness and readiness; readiness may verify
    database connectivity without exposing connection details.
-   Use database migrations during deployment; do not auto-reset
    production database.
-   Establish backup schedule according to hosting capability and school
    data importance.
-   Test restoring a backup into a separate environment before
    production launch.
-   Document how to rotate SMTP, Google OAuth, session and database
    secrets.
-   Define incident response contact, escalation path and steps to
    revoke sessions/credentials.
-   Export and bulk operations should be monitored for unusual volume
    where available.
-   Backup লক্ষ্য নির্ধারণ করুন: RPO/RTO (প্রস্তাব: দৈনিক full backup + সম্ভব হলে point-in-time recovery), encryption at rest, আলাদা location-এ কপি; restore rehearsal-এর ফলাফল লিখে রাখুন।
-   Monitoring/alerting: uptime check, error rate, DB connection/disk, failed-login spike, email delivery failure। Error tracking-এ PII scrub করুন (self-hosted/open-source অথবা free tier — terms যাচাই করে)।
-   Graceful shutdown (in-flight request শেষ করে বন্ধ), DB connection pooling (প্রয়োজনে PgBouncer) ও query timeout।
-   Application log ও audit log-এর retention ও access নিয়ম আলাদা করে লিখিত থাকবে।
-   Background job (export, cleanup, email retry) কীভাবে চলবে (in-process scheduler বনাম আলাদা worker) তা নির্ধারণ ও document করুন; job idempotent হবে।

------------------------------------------------------------------------

## 14. Deployment requirements

-   Frontend and backend deployed as separate services/builds.
-   Frontend gets only public config, such as API base URL and Google
    public client ID if needed.
-   Backend holds database, SMTP, Google client secret and session
    secrets.
-   Production uses HTTPS only.
-   Configure exact frontend origin in backend CORS.
-   Cookie domain, `Secure`, `SameSite`, proxy trust and session
    configuration must match the deployment topology.
-   Configure trusted proxy correctly before using IP-based rate limits
    behind a proxy.
-   Run migrations as a controlled release step.
-   Use separate development, staging and production
    credentials/databases.
-   Seed accounts and sample student data must never be deployed to
    production.
-   Verify hosting and email provider free-tier limits, data retention
    and backup options before selecting providers.
-   **Topology (গুরুত্বপূর্ণ):** cookie-based session ব্যবহার করলে frontend ও API একই registrable domain-এর subdomain-এ রাখুন (যেমন `app.example.com` ও `api.example.com`)। সম্পূর্ণ আলাদা domain-এ (cross-site) থাকলে `SameSite=Lax` cookie ও browser-এর third-party cookie blocking-এর কারণে login ভেঙে যেতে পারে; সেক্ষেত্রে reverse proxy দিয়ে একই origin-এর পেছনে রাখুন।
-   Next.js SSR/Server Component থেকে API call করলে user-এর cookie নিরাপদে forward করতে হবে এবং user-specific data যেন shared cache-এ না মেশে তা নিশ্চিত করতে হবে।
-   Security headers: HSTS, nonce/hash-ভিত্তিক CSP (Next.js), `Referrer-Policy`, `Permissions-Policy`, `X-Content-Type-Options`, `frame-ancestors`।
-   Container image (Dockerfile): non-root user, minimal base image, pinned version; image scan CI-তে।
-   Environment matrix (dev/staging/prod): আলাদা database, secret, OAuth client, SMTP ও storage bucket; staging-এ production data copy করা যাবে না (করতে হলে anonymize)।
-   Release ক্রম: migration → backend deploy → frontend deploy; rollback পরিকল্পনা লিখিত (backward-compatible migration, expand/contract)।

------------------------------------------------------------------------

## 15. Developer handover deliverables

Developer must provide:

1.  Separate `frontend/` and `backend/` source code.
2.  PostgreSQL Prisma schema and versioned migrations.
3.  `.env.example` for both apps, without real credentials.
4.  Root README with local setup commands.
5.  API documentation (`docs/API.md` or generated OpenAPI spec).
6.  Database relationship documentation (`docs/DATABASE.md`).
7.  Security checklist and threat notes (`docs/SECURITY.md`) — permission key তালিকা ও threat model সহ।
8.  Test plan and test commands (`docs/TEST-PLAN.md`).
9.  Seed script for development only.
10. CI pipeline for lint/typecheck/tests/security scans.
11. Deployment runbook and migration instructions (`docs/RUNBOOK.md`).
12. Backup/restore procedure.
13. List of known limitations and deferred features.
14. Demonstration of role-based access and cross-tenant isolation tests.
15. Architecture Decision Records (`docs/adr/`) — §18-এর open decision-গুলোর সিদ্ধান্ত সহ।
16. Docker Compose-ভিত্তিক local environment (`docker-compose.yml`).

------------------------------------------------------------------------

## 16. Root README setup template

Developer should replace placeholders with the final package scripts and
provider details.

``` bash
# 1. Clone repository (সব কমান্ড repository root থেকে)
git clone <repository-url>
cd school-management-saas

# 2. Local infrastructure চালু করুন (PostgreSQL, Mailpit; MinIO নেই — ADR-013)
docker compose up -d

# 3. Backend
cd backend
npm ci
cp .env.example .env          # মান বদলান; real secret commit করবেন না
npx prisma generate
npx prisma migrate dev
npm run seed                  # শুধু development
npm run dev                   # http://localhost:4000
cd ..

# 4. Frontend (নতুন terminal, repository root থেকে)
cd frontend
npm ci
cp .env.example .env.local
npm run dev                   # http://localhost:3000

# 5. Checks (backend ও frontend উভয় folder-এ)
npm run lint && npm run typecheck && npm test
```

Production-এ শুধু `npx prisma migrate deploy` ব্যবহার করুন; `migrate dev` বা `migrate reset` কখনো নয়। Local-এ পাঠানো email দেখতে Mailpit UI ব্যবহার করুন (সাধারণত `http://localhost:8025`)।

The final README must list exact prerequisites (Node.js version,
PostgreSQL version), scripts, ports, SMTP test mode, Google OAuth
callback URL, migration/seed commands, test commands and troubleshooting
notes. Do not invent provider-specific credentials or callback URLs
before deployment is selected.

------------------------------------------------------------------------

## 17. Final product rules — must not be weakened

1.  **Security is a core requirement, not a later enhancement.**
2.  Use free/open-source security libraries and free-tier capabilities
    where practical; paid security SaaS is not a mandatory MVP
    dependency.
3.  Never claim that a free plan guarantees full security;
    configuration, updates, tests, backups and operations are essential.
4.  Email OTP is only for email verification, not login.
5.  Frontend and backend must be separate apps; frontend must not
    contain server secrets.
6.  Every school-owned query and mutation must enforce server-side
    tenant isolation.
7.  Every protected API must enforce server-side authorization.
8.  Large lists must use server-side pagination/filter/sort, not
    download-all client filtering.
9.  Student academic history must be preserved when promoting to a new
    year.
10. Fees, payments, results, role changes and exports must have
    auditability.
11. No feature is complete until it has tests and acceptance checks.
12. No real credentials, personal data or production database dump may
    be committed to Git.

13. File uploads must use private storage, server-side authorization, tenant isolation and strict type/size validation.
14. Images must be compressed/resized on the frontend for bandwidth and re-validated/re-optimized on the backend with quality/readability preserved; remove EXIF/GPS metadata.
15. Never expose sensitive student/teacher documents through public predictable URLs or `frontend/public`.
16. Cross-tenant access-এ response `404`; ID জানলেই access নয়।
17. Duplicate-ঝুঁকিপূর্ণ mutation (payment, promotion, invoice generation) idempotent হবে।
18. Audit log append-only; password, OTP বা token কোথাও log হবে না।

------------------------------------------------------------------------

## 18. Open decisions — product owner-কে নিশ্চিত করতে হবে

নিচের সিদ্ধান্তগুলো spec-এ স্পষ্ট ছিল না। "প্রস্তাবিত default" ধরে কাজ শুরু করা যায়, তবে বাস্তবায়নের আগে নিশ্চিত করে `docs/adr/`-এ লিখে রাখুন (দেশ/প্রেক্ষাপট নিশ্চিত হলে default বদলাতে পারে)।

| ID | সিদ্ধান্ত | প্রস্তাবিত default | প্রভাব |
|---|---|---|---|
| D-1 | স্কুল কীভাবে তৈরি হবে — self-service sign-up, নাকি শুধু Platform Super Admin? | Self-service sign-up → স্কুল `pending`; Super Admin approve/suspend করতে পারবে | §3.2, §4.1.1, Phase 3 |
| D-2 | একজন user কি একাধিক স্কুলের member হতে পারবে? | Schema সমর্থন করবে; UI-তে school switcher | §3.1, §9 |
| D-3 | UI ভাষা, timezone, currency | বাংলা + ইংরেজি (i18n-ready), `Asia/Dhaka`, BDT; স্কুল-সেটিংয়ে পরিবর্তনযোগ্য | §6.1, §9 |
| D-4 | Platform Super Admin-এর জন্য TOTP MFA | MVP-তে বাধ্যতামূলক; অন্য role Post-MVP | §4.1.1 |
| D-5 | Attendance finalize-পরবর্তী teacher edit window | Teacher finalize করতে পারবে; 24 ঘণ্টা edit window | §7.3 |
| D-6 | Payment record ও verify-এর একই ব্যক্তির override | ডিফল্টে নিষিদ্ধ; স্কুল-সেটিংয়ে audit সহ override | §3.3, §7.3 |
| D-7 | Production hosting ও storage provider | অনির্ধারিত — নির্বাচনের আগে free-tier/terms যাচাই | §6.2, §14 |
| D-8 | Data retention/deletion সময়সীমা ও প্রযোজ্য আইন | Legal/product owner নিশ্চিত করবে | §5.1 |
| D-9 | Student ID format | স্কুল-কনফিগারযোগ্য | §7.3 |

------------------------------------------------------------------------

## 19. Revision history

| Version | বিবরণ |
|---|---|
| 1.0 | প্রাথমিক MVP specification |
| 1.2 | Backend NestJS 12-এ নির্ধারিত; `docs/` (6-document context) ও `CLAUDE.md`/`.cursorrules` যোগ; রেট-লিমিট/টেস্ট টুলিং TRD অনুযায়ী |
| 1.1 | Senior review: (ক) **Formatting** — pandoc-style table ও collapsed list GitHub-compatible করা, heading hierarchy (§6.2) ও numbering (`5A.`) ঠিক করা, সূচিপত্র যোগ। (খ) **স্ববিরোধ/অস্পষ্টতা সমাধান** — school তৈরির নিয়ম (D-1), HTTP status convention, Root README-র কমান্ড ক্রম। (গ) **ঘাটতি পূরণ** — `admission_applications`, `fee_structures`, invitations, reset token, idempotency ও export entity; Notices/Dashboard/Audit viewer ও File storage backend phase (3A, 8A); অতিরিক্ত API route ও frontend page। (ঘ) **Security জোরদার** — session/cookie ও CSRF default, password policy, Google account-linking, mass assignment, cross-tenant `404`, tenant-composite FK/RLS, cross-site cookie topology। (ঙ) **ছোট feature** — permission key catalog, segregation of duties, idempotency key, printable receipt, CSV UTF-8 BOM, student duplicate warning, Docker Compose local environment, i18n/বাংলা সমর্থন, error code catalogue |
