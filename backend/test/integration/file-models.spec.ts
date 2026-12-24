import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// P6-01 integration tests: file_assets + file_asset_variants (05_Schema §3.10)
// and the deferred composite FK report_exports(school_id, file_id) ->
// file_assets(school_id, id). Requires two connections to the SAME migrated
// throwaway database (DATABASE_URL -> sms_owner, SMS_APP_DATABASE_URL -> sms_app).

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../../../.env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl || !appUrl) {
  throw new Error(
    "DATABASE_URL (sms_owner) and SMS_APP_DATABASE_URL (sms_app) must be set for integration tests",
  );
}

const ownerPool = new pg.Pool({ connectionString: ownerUrl });
const appPool = new pg.Pool({ connectionString: appUrl });

interface Ctx {
  schoolId?: string;
  userId?: string;
  platformMode?: boolean;
}

const SET_CTX = `SELECT set_config('app.current_school_id', $1, true),
                        set_config('app.current_user_id', $2, true),
                        set_config('app.platform_mode', $3, true)`;

async function runAs<T extends pg.QueryResultRow>(
  pool: pg.Pool,
  ctx: Ctx,
  text: string,
  values: unknown[] = [],
): Promise<pg.QueryResult<T>> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(SET_CTX, [
      ctx.schoolId ?? "",
      ctx.userId ?? "",
      ctx.platformMode ? "on" : "off",
    ]);
    const result = await client.query<T>(text, values);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

function pgError(error: unknown): { code?: string; message: string } {
  const err = error as { code?: string; message?: string };
  return { code: err.code, message: err.message ?? String(error) };
}

const runId = randomUUID().slice(0, 8);
const schoolA = randomUUID();
const schoolB = randomUUID();
let userA = "";
let userB = "";
let ctxA: Ctx = {};
let ctxB: Ctx = {};

async function insertFile(
  ctx: Ctx,
  schoolId: string,
  uploader: string,
  label: string,
): Promise<string> {
  const rows = await runAs<{ id: string }>(
    ownerPool,
    ctx,
    `INSERT INTO file_assets
       (school_id, storage_key, original_name, mime_type, bytes, width, height, checksum_sha256, kind, uploaded_by)
     VALUES ($1, $2, '${label}.pdf', 'application/pdf', 2048, NULL, NULL, $3, 'other', $4)
     RETURNING id`,
    [
      schoolId,
      `key-${label}-${runId}`,
      Buffer.from(`checksum-${label}-${runId}`),
      uploader,
    ],
  );
  return rows.rows[0].id;
}

beforeAll(async () => {
  const users = await runAs<{ id: string }>(
    ownerPool,
    { platformMode: true },
    `INSERT INTO users (email, name) VALUES ($1, 'File Owner A'), ($2, 'File Owner B')
     RETURNING id`,
    [`p6-file-a-${runId}@example.test`, `p6-file-b-${runId}@example.test`],
  );
  // INSERT ... RETURNING two rows in one statement returns both in order.
  userA = users.rows[0].id;
  userB = users.rows[1].id;

  // Sign-up pattern (05_Schema §6): set the school id as context before INSERT.
  for (const [schoolId, owner, name] of [
    [schoolA, userA, "File School A"],
    [schoolB, userB, "File School B"],
  ] as const) {
    await runAs(
      ownerPool,
      { schoolId, userId: owner },
      `INSERT INTO schools (id, name, slug, created_by) VALUES ($1, $2, $3, $4)`,
      [
        schoolId,
        name,
        `p6-${name.toLowerCase().replace(/\s+/g, "-")}-${runId}`,
        owner,
      ],
    );
  }
  ctxA = { schoolId: schoolA, userId: userA };
  ctxB = { schoolId: schoolB, userId: userB };
});

afterAll(async () => {
  await Promise.all([ownerPool.end(), appPool.end()]);
});

describe("P6-01: file_assets + file_asset_variants models", () => {
  it("has the file_status and file_kind enums exactly as specified", async () => {
    const rows = await runAs<{ typname: string; labels: string[] }>(
      ownerPool,
      {},
      `SELECT t.typname, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS labels
         FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
        WHERE t.typname IN ('file_status', 'file_kind')
        GROUP BY t.typname ORDER BY t.typname`,
    );
    expect(rows.rows).toEqual([
      {
        typname: "file_kind",
        labels: [
          "profile_photo",
          "admission_document",
          "teacher_document",
          "notice_attachment",
          "result_attachment",
          "other",
        ],
      },
      {
        typname: "file_status",
        labels: ["pending", "processing", "ready", "rejected", "quarantined"],
      },
    ]);
  });

  it("applies the documented defaults and stores an image asset", async () => {
    const insert = await runAs<{ id: string }>(
      ownerPool,
      ctxA,
      `INSERT INTO file_assets
         (school_id, storage_key, mime_type, bytes, width, height, checksum_sha256, kind, uploaded_by)
       VALUES ($1, $2, 'image/webp', 5120, 512, 384, $3, 'profile_photo', $4)
       RETURNING id`,
      [schoolA, `key-defaults-${runId}`, Buffer.from(`sum-${runId}`), userA],
    );
    const row = await runAs<{
      status: string;
      version: number;
      original_name: string | null;
      deleted_at: Date | null;
      linked_entity_type: string | null;
    }>(
      ownerPool,
      ctxA,
      `SELECT status::text AS status, version, original_name, deleted_at, linked_entity_type
         FROM file_assets WHERE id = $1`,
      [insert.rows[0].id],
    );
    expect(row.rows[0]).toEqual({
      status: "pending",
      version: 1,
      original_name: null,
      deleted_at: null,
      linked_entity_type: null,
    });
  });

  it("rejects zero/negative bytes, non-allowlisted MIME and half links (CHECK)", async () => {
    const candidates: Array<{ label: string; sql: string; values: unknown[] }> =
      [
        {
          label: "bytes = 0",
          sql: `INSERT INTO file_assets (school_id, storage_key, mime_type, bytes, checksum_sha256, kind, uploaded_by)
              VALUES ($1, $2, 'application/pdf', 0, $3, 'other', $4)`,
          values: [schoolA, `k-zero-${runId}`, Buffer.from("x"), userA],
        },
        {
          label: "mime not allowed",
          sql: `INSERT INTO file_assets (school_id, storage_key, mime_type, bytes, checksum_sha256, kind, uploaded_by)
              VALUES ($1, $2, 'text/html', 10, $3, 'other', $4)`,
          values: [schoolA, `k-mime-${runId}`, Buffer.from("x"), userA],
        },
        {
          label: "linked type without id",
          sql: `INSERT INTO file_assets (school_id, storage_key, mime_type, bytes, checksum_sha256, kind, uploaded_by, linked_entity_type)
              VALUES ($1, $2, 'application/pdf', 10, $3, 'other', $4, 'student')`,
          values: [schoolA, `k-link1-${runId}`, Buffer.from("x"), userA],
        },
        {
          label: "linked id without type",
          sql: `INSERT INTO file_assets (school_id, storage_key, mime_type, bytes, checksum_sha256, kind, uploaded_by, linked_entity_id)
              VALUES ($1, $2, 'application/pdf', 10, $3, 'other', $4, $5)`,
          values: [
            schoolA,
            `k-link2-${runId}`,
            Buffer.from("x"),
            userA,
            randomUUID(),
          ],
        },
      ];
    for (const candidate of candidates) {
      const error = await runAs(
        ownerPool,
        ctxA,
        candidate.sql,
        candidate.values,
      ).catch(pgError);
      expect(error.code, candidate.label).toBe("23514");
    }
  });

  it("enforces variant label allowlist, positive sizes and unique (file_id, label)", async () => {
    const fileId = await insertFile(ctxA, schoolA, userA, "variants");
    await runAs(
      ownerPool,
      ctxA,
      `INSERT INTO file_asset_variants (school_id, file_id, label, storage_key, bytes, width, height)
       VALUES ($1, $2, '256', $3, 1280, 256, 192)`,
      [schoolA, fileId, `variant-ok-${runId}`],
    );

    const badLabel = await runAs(
      ownerPool,
      ctxA,
      `INSERT INTO file_asset_variants (school_id, file_id, label, storage_key, bytes, width, height)
       VALUES ($1, $2, '1024', $3, 1280, 256, 192)`,
      [schoolA, fileId, `variant-bad-label-${runId}`],
    ).catch(pgError);
    expect(badLabel.code).toBe("23514");

    const zeroBytes = await runAs(
      ownerPool,
      ctxA,
      `INSERT INTO file_asset_variants (school_id, file_id, label, storage_key, bytes, width, height)
       VALUES ($1, $2, '512', $3, 0, 256, 192)`,
      [schoolA, fileId, `variant-zero-${runId}`],
    ).catch(pgError);
    expect(zeroBytes.code).toBe("23514");

    const duplicate = await runAs(
      ownerPool,
      ctxA,
      `INSERT INTO file_asset_variants (school_id, file_id, label, storage_key, bytes, width, height)
       VALUES ($1, $2, '256', $3, 1280, 256, 192)`,
      [schoolA, fileId, `variant-dup-${runId}`],
    ).catch(pgError);
    expect(duplicate.code).toBe("23505");
  });

  it("adds the report_exports -> file_assets composite FK (cross-school file rejected 23503)", async () => {
    const fileB = await insertFile(ctxB, schoolB, userB, "report-fk");

    const ok = await runAs<{ id: string }>(
      ownerPool,
      ctxA,
      `INSERT INTO report_exports (school_id, requested_by, report_type, filters, file_id)
       VALUES ($1, $2, 'students', '{}'::jsonb, $3) RETURNING id`,
      [schoolA, userA, await insertFile(ctxA, schoolA, userA, "report-ok")],
    );
    expect(ok.rows[0].id).toBeTruthy();

    // School A cannot point a report export at school B's file: the composite
    // FK (school_id, file_id) rejects it.
    const cross = await runAs(
      ownerPool,
      ctxA,
      `INSERT INTO report_exports (school_id, requested_by, report_type, filters, file_id)
       VALUES ($1, $2, 'students', '{}'::jsonb, $3)`,
      [schoolA, userA, fileB],
    ).catch(pgError);
    expect(cross.code).toBe("23503");

    // A report export with a NULL file_id is fine (FK MATCH SIMPLE).
    const nullFile = await runAs(
      ownerPool,
      ctxA,
      `INSERT INTO report_exports (school_id, requested_by, report_type, filters)
       VALUES ($1, $2, 'students', '{}'::jsonb)`,
      [schoolA, userA],
    );
    expect(nullFile.rowCount).toBe(1);
  });

  it("keeps the partial indexes and updated_at triggers of §3.10", async () => {
    const indexes = await runAs<{ indexname: string; indexdef: string }>(
      ownerPool,
      {},
      `SELECT indexname, indexdef FROM pg_indexes
        WHERE schemaname = 'public'
          AND indexname IN ('file_assets_school_linked_idx', 'file_assets_orphan_idx')`,
    );
    const defs = new Map(indexes.rows.map((r) => [r.indexname, r.indexdef]));
    expect(defs.get("file_assets_school_linked_idx")).toContain(
      "WHERE (deleted_at IS NULL)",
    );
    expect(defs.get("file_assets_orphan_idx")).toContain(
      "'pending'::file_status",
    );

    const triggers = await runAs<{ tgname: string }>(
      ownerPool,
      {},
      `SELECT tgname FROM pg_trigger
        WHERE tgrelid = 'public.file_assets'::regclass AND NOT tgisinternal
        ORDER BY tgname`,
    );
    expect(triggers.rows.map((r) => r.tgname)).toEqual([
      "file_assets_set_updated_at",
    ]);
  });

  it("sms_app reads/writes file_assets only inside its own tenant context", async () => {
    const ctxAppA: Ctx = { schoolId: schoolA, userId: userA };
    const own = await runAs<{ count: number }>(
      appPool,
      ctxAppA,
      `SELECT count(*)::int AS count FROM file_assets WHERE school_id = $1`,
      [schoolA],
    );
    expect(own.rows[0].count).toBeGreaterThan(0);
    const foreign = await runAs<{ count: number }>(
      appPool,
      ctxAppA,
      `SELECT count(*)::int AS count FROM file_assets WHERE school_id = $1`,
      [schoolB],
    );
    expect(foreign.rows[0].count).toBe(0);
    const noContext = await runAs<{ count: number }>(
      appPool,
      {},
      `SELECT count(*)::int AS count FROM file_assets`,
    );
    expect(noContext.rows[0].count).toBe(0);
  });
});
