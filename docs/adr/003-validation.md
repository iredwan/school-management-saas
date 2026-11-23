# ADR-003 — Validation: Nest 12 Standard Schema + Zod schemas from @sms/contracts

- **Status:** Accepted (P0-12 spike result, 2026-11-23)
- **Evidence:** spike branch `spike/p0-12` (commit `523327a`, not merged); official docs verified 2026-11-23 at `docs.nestjs.com/application/validation` and `docs.nestjs.com/openapi/introduction`

## Context

TRD §3.5 requires every request body validated against Zod schemas (`.strict()`), failures mapped to
**422 `VALIDATION_ERROR`** with the standard envelope (`error.code`, `error.fieldErrors`, `meta.requestId`),
and OpenAPI generated from the same schemas. Schemas live in `@sms/contracts` and are shared with the
frontend — never copied into the backend. `class-validator` is forbidden (TRD).

The P0-12 plan line guessed the API as `@Body({ schema })` with a "Standard Schema pipe". Verified
against the official Nest 12 documentation:

- `@Body({ schema })`, `@Query({ schema })`, `@Param({ schema })` (and `@MessageBody`/`@Payload`) all
  accept a **Standard Schema**-compatible schema (Zod 4, Valibot, ArkType).
- **`StandardSchemaValidationPipe` is first-party**, exported from `@nestjs/common`. Bound globally, it
  validates only the parameters that declare a `schema` and passes everything else through — safe to
  adopt incrementally. **No custom `ZodValidationPipe` is needed.**
- Default failure is `400` with Nest's own error shape. Both the status and the body are
  overridable: pipe options `errorHttpStatusCode` and `exceptionFactory(issues)` (each issue has
  `message` and optional `path` segments that are either keys or `{ key }` objects).
- Unknown properties are the **schema's** business: `z.strictObject()` rejects them (like
  `forbidNonWhitelisted`), `z.object()` strips them, `z.looseObject()` keeps them.
- OpenAPI: **`@nestjs/swagger` picks up `schema`-decorated parameters natively.** Zod ≥ 4.2 implements
  the Standard JSON Schema extension (`~standard.jsonSchema`), so Nest converts Zod schemas itself —
  **no converter library** (no `zod-openapi` dependency) is needed. An optional
  `standardSchemaConverter` exists in `SwaggerDocumentOptions` for libraries without the extension.
- Schemas compose with Zod's own methods (`partial()`, `pick()`, `omit()`, `extend()`, `z.array()`),
  replacing Nest's mapped-type utilities for schema-based endpoints.

## Decision

1. All request inputs are validated with **`StandardSchemaValidationPipe`** (from `@nestjs/common`)
   bound globally in `main.ts`; per-parameter **`schema`** option on `@Body`/`@Query`/`@Param`.
2. Schemas are authored in **`@sms/contracts`** (domain folders), typed with `z.infer`, and imported by
   both backend controllers and frontend forms. `class-validator`/DTO-class validation is not used.
3. Strictness: request-body schemas use **`z.strictObject()`** (Zod 4; equivalent to the old
   `.strict()`), so unknown keys are rejected rather than stripped (TRD §3.5, S-04 posture).
4. Error mapping (P2-04 implements permanently): the pipe is configured with an `exceptionFactory`
   that returns **`UnprocessableEntityException` (422)** carrying exactly the TRD envelope:
   `{ error: { code: 'VALIDATION_ERROR', message: 'Validation failed', fieldErrors }, meta: { requestId } }`.
   `fieldErrors` maps dotted paths to messages.
5. OpenAPI is generated from the same Zod schemas by `@nestjs/swagger` **without any converter**;
   the document is served via `SwaggerModule.setup` (JSON at `/api-json`).

## Spike findings (all proven, see spike branch tests)

1. **(খ) Valid input → 200.** Nest's `@Post` defaults to **201**; endpoints that must return 200 need
   an explicit `@HttpCode(HttpStatus.OK)`.
2. **(ক) Unknown key on a `z.strictObject()` schema → 422 `VALIDATION_ERROR` + `fieldErrors`.**
   Zod 4 reports the unrecognized key with an **empty path** and the key inside the message
   (`Unrecognized key: "extra"`) — the `exceptionFactory` extracts the key from the message and uses
   it as the `fieldErrors` key. Invalid values map normally (`name`, `age` paths).
3. **(গ) OpenAPI from Zod works natively** — the generated document's request-body schema (inline or
   `$ref`) contains the Zod properties, `required`, and `additionalProperties: false` — with **no**
   `standardSchemaConverter` and **no** extra dependency (`@nestjs/swagger@12.0.5` from the lock).
4. **(ঘ) The schema is imported from `@sms/contracts`** (`sampleEchoSchema`), shared with the
   frontend — the backend holds no copy.
5. `meta.requestId` in the spike used `crypto.randomUUID()`; **P2-05** wires the real requestId
   middleware, and P2-04 moves the factory into a production `AppValidationPipe` with the same shape.
6. Backend needs **`@types/node`** in devDependencies once it touches Node built-ins (`node:crypto`);
   TS 6.0 + `nodenext` also required **`"types": ["node"]`** in `backend/tsconfig.json` for the
   globals to load (both done on the spike branch; P2-04 replicates on `main`).
7. `POST` handlers default to 201 — the 422/200 mappings of TRD §3.5 must be asserted in tests so the
   default never silently leaks.

## Consequences

- P2-04 implements the production pipe (422 factory above) and P2-05 the requestId middleware — the
  spike's `exceptionFactory` shape is the contract they must reproduce.
- Schemas accumulate per domain in `@sms/contracts`; contracts are built (`npm run build`) before any
  backend typecheck that consumes them (WF-16).
- The spike code (controller, pipe factory, tests, `samples` schema) lives on `spike/p0-12` and is not
  merged; `main` receives only this ADR, the Decisions log entry and the plan update. No permanent
  test is kept on `main` because the real implementation (P2-04) will carry its own tests against the
  production pipe; the spike branch is retained for reference.
