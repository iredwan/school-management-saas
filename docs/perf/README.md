# Performance check (P15-05)

- **Dataset:** `node backend/scripts/perf-seed.mjs` seeds one active school with
  10,000 students, 10,000 guardians, 10,000 primary guardian links and 10,000
  active enrollments (`perf.admin@example.test` admin login).
- **Load profile:** `perf/students-list.js` (k6) runs 5 req/s for 24 s = 120
  requests across pages 1–50 with and without search terms (stays inside the
  general 300/min/user rate limit of ADR-007).
- **Threshold:** p95 `GET /api/v1/students` ≤ 300 ms (PRD success metric).
- **Result (2026-12-25):** p95 **134.1 ms**, 0 failed checks, threshold green.
  The existing indexes (school/status/full_name, trigram search indexes,
  enrollment composite indexes) were sufficient — no new index required.
- **Raw report:** `docs/perf/k6-students-list.txt` (k6 0.54.0 pinned digest).
