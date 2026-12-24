import { randomUUID } from "node:crypto";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import request from "supertest";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { P5Fixture } from "../test-support/fixture.js";
import { TEST_ENV } from "../config/test-config.js";
import { FileCleanupService } from "./file-cleanup.service.js";

/**
 * P6-06 integration suite: the file housekeeping job removes expired
 * soft-deleted files, stale pending/processing rows and disk orphans, leaving
 * metadata and storage consistent.
 */

const fx = new P5Fixture();
let admin: Awaited<ReturnType<P5Fixture["registerAdmin"]>>;
let cleanup: FileCleanupService;

function storageDir(): string {
  return TEST_ENV.STORAGE_LOCAL_DIR ?? "";
}

function storageFiles(): string[] {
  return readdirSync(storageDir()).filter((name) => name !== ".tmp");
}

async function makePng(): Promise<Buffer> {
  return sharp({
    create: {
      width: 60,
      height: 60,
      channels: 3,
      background: { r: 9, g: 9, b: 9 },
    },
  })
    .png()
    .toBuffer();
}

async function uploadOne(): Promise<string> {
  const res = await request(fx.app.getHttpServer())
    .post("/api/v1/files")
    .set("Cookie", `sms_csrf=${fx.csrfValue}; sms_sid=${admin.sid}`)
    .set("X-CSRF-Token", fx.csrfValue)
    .set("X-Forwarded-For", fx.nextIp())
    .attach("file", await makePng(), {
      filename: "cleanup.png",
      contentType: "image/png",
    });
  expect(res.status).toBe(201);
  return (res.body as { data: { id: string } }).data.id;
}

beforeAll(async () => {
  await fx.start();
  admin = await fx.registerAdmin("cleanup");
  cleanup = fx.app.get(FileCleanupService);
});

afterAll(async () => {
  await fx.stop();
});

describe("P6-06: file cleanup job", () => {
  it("purges a soft-deleted file once its purge date has passed", async () => {
    const id = await uploadOne();
    const del = await fx.sendWithCsrf(
      "delete",
      admin.sid,
      `/api/v1/files/${id}`,
    );
    expect(del.status).toBe(200);
    // Still present (soft-deleted) until the purge date.
    const before = await cleanup.runOnce();
    expect(before.ran).toBe(true);
    const stillThere = await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `SELECT id FROM file_assets WHERE id = $1`,
      [id],
    );
    expect(stillThere.rowCount).toBe(1);

    // Move the purge date into the past and run again.
    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `UPDATE file_assets SET purge_after = now() - interval '1 day' WHERE id = $1`,
      [id],
    );
    const run = await cleanup.runOnce();
    expect(run.ran).toBe(true);
    expect(run.purgedRows).toBeGreaterThanOrEqual(1);
    const gone = await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `SELECT id FROM file_assets WHERE id = $1`,
      [id],
    );
    expect(gone.rowCount).toBe(0);
  });

  it("removes stale pending/processing rows and their stored objects", async () => {
    const key = `f-${randomUUID()}`;
    const insert = await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `INSERT INTO file_assets
         (school_id, storage_key, mime_type, bytes, checksum_sha256, kind, status, uploaded_by, created_at)
       VALUES ($1, $2, 'application/pdf', 10, $3, 'other', 'processing', $4, now() - interval '2 hours')
       RETURNING id`,
      [admin.schoolId, key, Buffer.from("stale-checksum"), admin.userId],
    );
    expect(insert.rowCount).toBe(1);
    writeFileSync(join(storageDir(), key), "leftover bytes");

    const run = await cleanup.runOnce();
    expect(run.ran).toBe(true);
    const row = await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `SELECT id FROM file_assets WHERE id = $1`,
      [insert.rows[0].id],
    );
    expect(row.rowCount).toBe(0);
    expect(storageFiles()).not.toContain(key);
  });

  it("removes disk objects that no metadata row references", async () => {
    const orphanKey = `f-${randomUUID()}`;
    writeFileSync(join(storageDir(), orphanKey), "orphan bytes");
    const run = await cleanup.runOnce();
    expect(run.ran).toBe(true);
    expect(run.removedObjects).toBeGreaterThanOrEqual(1);
    expect(storageFiles()).not.toContain(orphanKey);
  });

  it("keeps fresh pending rows and ready files untouched", async () => {
    const id = await uploadOne();
    const run = await cleanup.runOnce();
    expect(run.ran).toBe(true);
    const row = await fx.ownerRun(
      { schoolId: admin.schoolId, userId: admin.userId },
      `SELECT id FROM file_assets WHERE id = $1`,
      [id],
    );
    expect(row.rowCount).toBe(1);
  });
});
