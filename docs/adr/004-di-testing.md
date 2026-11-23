# ADR-004 — DI under Vitest: `@Inject(Token)` rule confirmed; Supertest e2e pattern adopted

- **Status:** Accepted (P0-13 spike result, 2026-11-23)
- **Evidence:** spike branch `spike/p0-13` (commit `a62155b`, not merged); official docs verified
  2026-11-23 at `docs.nestjs.com/fundamentals/testing`

## Context

AGENTS.md / TRD §3.1 mandate `@Inject(Token)` for every constructor dependency, with ESM `.js`
relative imports. P0-13 was tasked to prove this works under Vitest (unit) and Supertest (e2e), to
probe what happens WITHOUT `@Inject`, to demonstrate ESM circular-import behavior, and to check the
official Nest 12 testing guidance.

Verified from the official docs first: Nest 12's testing chapter uses **Vitest as the default
runner** for newly generated projects, shows unit tests via `Test.createTestingModule().compile()`,
e2e via `createNestApplication()` + `app.init()` + `request(app.getHttpServer())` (Supertest), and
mentions **no transformer packages** for Vitest (Jest's ts-jest/SWC transformers are the Jest-side
concern). Our setup needs no `vitest.config` at all — defaults work.

## Findings (all empirical, on `spike/p0-13`)

1. **Unit DI with `@Inject(Token)` works.** A string-token provider
   (`{ provide: SPIKE_GREETING, useValue: … }`) injected into `SpikeDiService` via
   `@Inject(SPIKE_GREETING)` resolves under `Test.createTestingModule().compile()` and the service
   behaves (Vitest, green).
2. **Supertest e2e works in ESM.** `import request from "supertest"` (CJS default export consumed
   through Vitest's interop; types via the newly locked `@types/supertest@7.2.1`, which declares no
   peer constraints) against `app.init()` + `request(app.getHttpServer())` returns the expected 200
   JSON for `GET /spike/di?name=supertest` and the fallback branch.
3. **Negative probe surprised us: type-only injection (no `@Inject`) does NOT fail under Vitest.**
   `compile()` resolves and the service works. Reason: current esbuild (Vitest 5's transformer)
   **does emit `design:paramtypes`** from `experimentalDecorators` + `emitDecoratorMetadata`, so
   class-typed parameters carry metadata in this runner.
4. **Circular imports behave differently per toolchain** (proven three ways):
   - `tsc 6.0.3` (typecheck): module-level `const` template-literal circles make the **compiler
     itself crash** with `RangeError: Maximum call stack size exceeded` (template-literal type
     inference recurses). Explicit `: string` annotations break the inference cycle.
   - **Vitest/esbuild transform:** the same circle does **not** throw — the partially-initialized
     binding is read as `undefined` and leaks (`A_VALUE === "A(<B(<undefined>)>)"`).
   - **Native Node ESM** (the tsc-compiled `dist`, run with `node -e import(...)`): the circle
     throws `ReferenceError: Cannot access 'A_VALUE' before initialization` (TDZ) — this is the
     production behavior.
   - Hoisted **function declarations** survive the circle in all forms (call-time access);
     restructuring (shared module or hoisted functions) is the fix for value circles.
   - For **DI** circulars (class providers referencing each other), the documented Nest fix is
     `@Inject(forwardRef(() => OtherService))` plus `@forwardRef()` on the class — recommended to
     **avoid by module decomposition**; the snippet from the Nest circular-dependency chapter applies.

## Decision

1. **The `@Inject(Token)` rule stays unchanged (TRD §3.1 / AGENTS.md).** Finding 3 shows it would
   "happen to work" under today's Vitest transform — exactly the kind of transform-dependent luck
   the rule exists to remove: metadata emission differs per toolchain (SWC recipe, `tsx`, future
   runners), **interface-typed parameters can never be resolved from metadata** (no runtime value),
   and explicit tokens make the graph deterministic and runner-independent. **No rule-change
   proposal is made.**
2. **e2e convention adopted from the docs:** Supertest over `app.init()` + `getHttpServer()`,
   doubles via `overrideProvider()`, files under `backend/test/*.e2e-spec.ts` (P1-08/P2-05 wiring);
   the spike keeps its files under `src/spike/di/` only.
3. **Circular imports:** value-level circular imports stay forbidden (S-rule posture: they crash
   tsc, leak `undefined` under Vitest, and throw TDZ in production); DI circulars, if ever needed,
   use `forwardRef` — otherwise decompose modules.

## Consequences

- P1-08 (RLS integration) and P2-05 write their e2e suites with the Supertest pattern above.
- Backend `package.json` gains `supertest@7.3.1` + `@types/supertest@7.2.1` on `main` when the first
  e2e suite lands (both already in `docs/VERSIONS.lock.md`; done on the spike branch).
- `@types/node` + `"types": ["node"]` in `backend/tsconfig.json` reach `main` with P2-04 (first
  Node built-in usage).
- Runner-dependent quirks documented here must be re-verified if the Vitest/Vite major version
  changes (transform behavior is not guaranteed by a spec).
