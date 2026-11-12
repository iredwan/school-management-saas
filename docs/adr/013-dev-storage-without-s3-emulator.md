# ADR-013 — Dev storage runs on the local driver; no S3 service in the dev Compose stack

- **Status:** Accepted (Product Owner decision, 2026-11-12)
- **Supersedes (locally):** TRD §1.1 dev image list (minio/minio), TRD §5 "MinIO locally" as the dev object store

## Context

TRD §1.1 pinned `minio/minio` (+ `minio/mc` for bucket init) as the dev-time S3-compatible store. During task **P0-06** (2026-11-12) the images were found unavailable:

- `docker pull minio/minio:latest` → "repository does not exist"
- Docker Hub API returns **404** for both `minio/minio` and `minio/mc` (repositories removed)
- `quay.io/minio/*:latest` denies anonymous pulls (**401 UNAUTHORIZED**)
- min.io's container documentation now promotes the commercial **AIStor** product

The P0-06 execution rules (PO, 2026-11-12) forbade the agent from self-selecting an alternative. The Product Owner chose option (C): proceed **without any S3 service in dev**, using the existing local storage driver.

## Decision

1. The dev `docker-compose.yml` contains **only** `postgres` and `mailpit`. **No S3 emulator service.**
2. Dev and test environments run file storage through `STORAGE_DRIVER=local` (TRD §3.5 local driver; private directory on disk, gitignored).
3. A dev S3-compatible emulator is selected by a separate ADR **before task P6-02** (inserted as task **P6-01b**): the agent must first verify license, maintenance status, and our required S3 operations (**put, get, delete, presigned URL**) and present a proposal with evidence — it must **not** self-select. Candidate on record: SeaweedFS (Apache-2.0, active).
4. The production storage provider remains governed by Open Decision **D-7**; the dev emulator choice may follow that choice.

## Consequences

- P0-06 verification scope drops all MinIO checks (console reachability, bucket presence) — recorded on the P0-06 task line in `docs/06_Plan.md`.
- `P6-02` contract tests run against the local driver and the emulator chosen in P6-01b (update: "both" = local + chosen S3 emulator).
- `.env.example` keeps `S3_*` placeholders for the future emulator and sets `STORAGE_DRIVER=local` as the dev default.
- TRD §1.1, §2, §5, `docs/00_Business_Spec_bn.md`, and `AGENTS.md` are annotated with short references to this ADR (meaning otherwise unchanged).
- No Code change to the backend `StorageDriver` abstraction is needed: TRD §3.5 already defines the local + s3 drivers.
