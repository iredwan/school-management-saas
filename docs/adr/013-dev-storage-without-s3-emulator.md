# ADR-013 — No object storage in MVP: files live on the host's private disk (local driver only)

- **Status:** Accepted (Product Owner decision **2026-11-20**) — this revision **supersedes** the 2026-11-12 acceptance of the same ADR (which had kept a future dev S3 emulator selectable via task P6-01b)

## Context

1. TRD §1.1 originally pinned `minio/minio` as the dev object store. During **P0-06** (2026-11-12) the images proved unavailable: Docker Hub API returns 404 for both `minio/minio` and `minio/mc` (repositories removed), `quay.io/minio/*` denies anonymous pulls (401), and min.io's container docs now promote the commercial AIStor product.
2. The PO first chose option (C): no S3 service in the dev compose, `STORAGE_DRIVER=local` for dev, and a dev S3 emulator to be selected later by a separate ADR (task P6-01b).
3. On **2026-11-20** the PO revised the decision: MVP ships **no object storage service at all** — no MinIO, no SeaweedFS, no S3 emulator, no CDN. Files live on the hosting server's own private disk. Task **P6-01b is removed**.

## Decision

1. The `StorageDriver` interface remains (TRD §3.5), but MVP ships exactly **one** implementation: **`local`**. The **S3 driver is out of MVP scope**; there is no S3 service in dev or production.
2. Files are stored in the private directory configured by `STORAGE_LOCAL_DIR` — the **host's own disk**, outside any web/public root. Hard requirements (boot validation, random keys, path-traversal tests, authorised-API-only downloads, backups, persistent volume, disk-space guard, single-instance assumption) are codified in **TRD §3.7 "Local storage requirements"**.
3. Downloads always stream through our authorised API endpoint. **There are no signed URLs in MVP**; `S3_*` env vars and `SIGNED_URL_TTL_SECONDS` are removed.
4. Production storage provider decision **D-7 is closed for MVP**: the host disk is the storage. Introducing object storage later requires a new ADR and a PRD change.

## Consequences

- `.env.example`: no `S3_*`; `STORAGE_DRIVER=local` and an absolute-path `STORAGE_LOCAL_DIR` placeholder.
- TRD §1.2 loses the `@aws-sdk` rows; §2 tree and §5 third-party table updated; §8 loses `S3_*`/`SIGNED_URL_TTL_SECONDS`; **new §3.7** documents the requirements.
- Plan: **P6-01b removed**; P6-02 = local driver only; P6-05 = authorised API streaming only (no signed URLs); P15-06 (persistent volume/disk) and P15-07 (database + storage backed together) updated.
- Multiple backend instances sharing files would need a **separate ADR** (MVP is single-instance per ADR-007).
- `docs/VERSIONS.lock.md` drops the `@aws-sdk` rows (they were never installed).
