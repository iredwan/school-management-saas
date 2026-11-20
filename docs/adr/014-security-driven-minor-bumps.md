# ADR-014 — Security-driven minor bumps: next 16.4.6, @nestjs/* 12.5.1

- **Status:** Accepted (Product Owner decision, 2026-11-20 — option (A) on the P0-09 audit blocker)
- **Supersedes (versions only):** TRD §1.2 Nest quartet **12.1.1** and §1.3 next **16.3.8** pins

## Context

`npm audit --omit=dev --audit-level=high` failed on production dependencies (2026-11-20):

- **next 16.0.0–16.4.4 — 1 critical + several high** (npm audit cluster: RCE in the Image Optimization API when SVG files are used, DoS via Server Actions, RCE in `use cache` typed-array functions, cache-poisoning/information-disclosure advisories). Fix: `next@16.4.6`.
- **@nestjs/platform-express 12.0.0-alpha.0–12.2.0 — high** via bundled `multer 2.0.0–2.4.0` (DoS via pending asynchronous fileFilter). Fix: `@nestjs/platform-express@12.5.1` (pins `multer 2.5.0`).

Exact advisory IDs are intentionally **not** embedded in repo text (gitleaks `generic-api-key` entropy false positive on `GHSA-…` tokens; see `.gitleaksignore` policy). They are reproducible any time via `npm audit --omit=dev --json` at the pre-bump lockfile.

## Decision

1. Bump (both non-major, approved by PO as **security exceptions to the 14-day fresh-version rule**, WF-14):
   - `next` **16.3.8 → 16.4.6** (published 2026-11-09 — 4 days old at install → exception).
   - `@nestjs/{common,core,platform-express,testing}` **12.1.1 → 12.5.1** (published 2026-11-16 — 4 days old at install → exception; lockstep, all four identical).
   - Post-install verification: `npm audit signatures` run and reported.
2. All other packages remain on their locked versions. `@nestjs/cli` stays 12.0.11 (its peers are all optional build tools; no `@nestjs/*` peer overlap with 12.5.1). `rxjs 7.8.2` / `reflect-metadata 0.2.2` still satisfy the unchanged Nest 12.5.1 peer ranges (`^7.1.0` / `^0.1.12 || ^0.2.0`).
3. `react`/`react-dom` remain 19.2.9 — `next@16.4.6` peers accept `^19.0.0` (verified from `npm view next@16.4.6 peerDependencies`); no @types change needed.

## Breaking-change review

- **next v16.4.6** release notes: "This release is backporting bug fixes" — Tailwind 4.3.3 pin in create-next-app/tests (matches our lock), automatic compression of route-handler responses when not already compressed, Turbopack dev GC fixes. No breaking changes.
- **nest v12.5.1** release notes: additive feature (module metadata as root module), bug fixes (date pipe, kafka headers/connection, nunjucks view rendering), enhancements (graceful shutdown for rmq/tcp/mqtt/redis/nats transports — unused by us in MVP), docs. No breaking changes.

## Consequences

- TRD §1.2/§1.3, `docs/VERSIONS.lock.md`, and the plan record the new exact versions.
- `npm audit --omit=dev --audit-level=high` returns **0 vulnerabilities** after the bump — the P0-10 CI gate can be green.
- `multer`: `platform-express@12.5.1` pins exactly `2.5.0`, identical to the WF-06 lock selection; the P6-03 direct `multer@2.5.0 -E` install dedupes to a single copy — no audit divergence.
- If a future advisory forces another out-of-cycle bump, the same ADR + security-exception pattern applies.
