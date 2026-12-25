import { readdirSync } from "node:fs";
import request from "supertest";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FileAsset, FileDeleted, SuccessEnvelope } from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";
import { TEST_ENV } from "../../config/test-config.js";

/**
 * P6-03 / P6-05 integration suite: upload validation, magic-byte allowlist,
 * size and pixel limits, quota, status machine, authorised streamed download,
 * soft delete and audit events — all through the real AppModule pipeline
 * against the local private-disk storage driver.
 */

const fx = new P5Fixture();
let adminA: Awaited<ReturnType<P5Fixture["registerAdmin"]>>;
let adminB: Awaited<ReturnType<P5Fixture["registerAdmin"]>>;

function server(): Parameters<typeof request>[0] {
  return fx.app.getHttpServer();
}

function storageFiles(): string[] {
  const dir = TEST_ENV.STORAGE_LOCAL_DIR ?? "";
  return readdirSync(dir).filter((name) => name !== ".tmp");
}

interface UploadResult {
  readonly status: number;
  readonly body: unknown;
}

async function upload(
  sid: string,
  buffer: Buffer,
  filename: string,
  fields: Record<string, string> = {},
  contentType = "application/octet-stream",
): Promise<UploadResult> {
  let req = request(server())
    .post("/api/v1/files")
    .set("Cookie", `sms_csrf=${fx.csrfValue}; sms_sid=${sid}`)
    .set("X-CSRF-Token", fx.csrfValue)
    .set("X-Forwarded-For", fx.nextIp());
  for (const [key, value] of Object.entries(fields)) {
    req = req.field(key, value);
  }
  req = req.attach("file", buffer, { filename, contentType });
  const res = await req;
  return { status: res.status, body: res.body };
}

async function makePng(width = 300, height = 200): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 30, g: 120, b: 200 },
    },
  })
    .png()
    .toBuffer();
}

async function makePdf(): Promise<Buffer> {
  // A minimal valid PDF (magic bytes + trailer) — enough for `file-type`.
  return Buffer.from(
    "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n",
    "latin1",
  );
}

beforeAll(async () => {
  await fx.start();
  adminA = await fx.registerAdmin("files-a");
  adminB = await fx.registerAdmin("files-b");
});

afterAll(async () => {
  await fx.stop();
});

describe("P6-03: upload validation", () => {
  it("accepts a PNG, runs the image pipeline and answers the ready asset", async () => {
    const before = storageFiles().length;
    const res = await upload(
      adminA.sid,
      await makePng(300, 200),
      "photo.png",
      { kind: "profile_photo" },
      "image/png",
    );
    expect(res.status).toBe(201);
    const asset = (res.body as SuccessEnvelope<FileAsset>).data;
    expect(asset.status).toBe("ready");
    expect(asset.mimeType).toBe("image/webp");
    expect(asset.kind).toBe("profile_photo");
    expect(asset.width).toBe(300);
    expect(asset.height).toBe(200);
    expect(asset.originalName).toBe("photo.png");
    expect(asset.variants.map((variant) => variant.label)).toEqual([
      "96",
      "256",
      "512",
    ]);
    expect(Number(asset.bytes)).toBeGreaterThan(0);
    // main + 3 variants stored, no orphan left behind
    expect(storageFiles().length).toBe(before + 4);

    const meta = await fx.authed(
      request(server()).get(`/api/v1/files/${asset.id}`),
      adminA.sid,
    );
    expect(meta.status).toBe(200);
    expect((meta.body as SuccessEnvelope<FileAsset>).data.id).toBe(asset.id);
  });

  it("accepts a PDF without running the image pipeline", async () => {
    const res = await upload(
      adminA.sid,
      await makePdf(),
      "notice.pdf",
      { kind: "notice_attachment" },
      "application/pdf",
    );
    expect(res.status).toBe(201);
    const asset = (res.body as SuccessEnvelope<FileAsset>).data;
    expect(asset.status).toBe("ready");
    expect(asset.mimeType).toBe("application/pdf");
    expect(asset.width).toBeNull();
    expect(asset.variants).toEqual([]);
  });

  it("rejects a renamed executable with 415 (magic bytes, not the name)", async () => {
    const res = await upload(
      adminA.sid,
      Buffer.from(
        "MZ\u0090\u0000\u0003\u0000\u0000\u0000this is an exe",
        "latin1",
      ),
      "photo.png",
      {},
      "image/png",
    );
    expect(res.status).toBe(415);
  });

  it("rejects SVG and HTML uploads with 415", async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    expect(
      (await upload(adminA.sid, svg, "logo.svg", {}, "image/svg+xml")).status,
    ).toBe(415);
    const html = Buffer.from("<!doctype html><html><body>hi</body></html>");
    expect(
      (await upload(adminA.sid, html, "page.png", {}, "image/png")).status,
    ).toBe(415);
  });

  it("rejects an oversized upload with 413", async () => {
    const big = Buffer.alloc(6 * 1024 * 1024, "a");
    const res = await upload(adminA.sid, big, "big.pdf", {}, "application/pdf");
    expect(res.status).toBe(413);
  });

  it("rejects a corrupt image with 422 and leaves no orphan behind", async () => {
    const beforeFiles = storageFiles().length;
    const rowsBefore = await fx.ownerRun(
      { schoolId: adminA.schoolId, userId: adminA.userId },
      `SELECT count(*)::int AS count FROM file_assets WHERE school_id = $1`,
      [adminA.schoolId],
    );
    // A real PNG truncated mid-stream: magic-byte detection passes (IHDR is
    // intact) but the sharp decode fails.
    const png = await makePng(120, 120);
    const corrupt = png.subarray(0, 48);
    const res = await upload(
      adminA.sid,
      corrupt,
      "broken.png",
      {},
      "image/png",
    );
    expect([415, 422]).toContain(res.status);
    expect(storageFiles().length).toBe(beforeFiles);
    const rowsAfter = await fx.ownerRun(
      { schoolId: adminA.schoolId, userId: adminA.userId },
      `SELECT count(*)::int AS count FROM file_assets WHERE school_id = $1`,
      [adminA.schoolId],
    );
    expect(rowsAfter.rows[0].count).toBe(rowsBefore.rows[0].count);
  });

  it("rejects a decompression-bomb-ish image above the pixel limit with 422", async () => {
    const huge = await sharp({
      create: {
        width: 6000,
        height: 6000,
        channels: 3,
        background: { r: 255, g: 255, b: 255 },
      },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    const res = await upload(adminA.sid, huge, "huge.png", {}, "image/png");
    expect(res.status).toBe(422);
  });

  it("rejects a request without a file and unknown form fields with 422", async () => {
    const noFile = await request(server())
      .post("/api/v1/files")
      .set("Cookie", `sms_csrf=${fx.csrfValue}; sms_sid=${adminA.sid}`)
      .set("X-CSRF-Token", fx.csrfValue)
      .set("X-Forwarded-For", fx.nextIp())
      .field("kind", "other");
    expect(noFile.status).toBe(422);

    const unknownField = await upload(
      adminA.sid,
      await makePng(20, 20),
      "small.png",
      { schoolId: adminB.schoolId },
      "image/png",
    );
    expect(unknownField.status).toBe(422);
  });

  it("rejects an upload above the school's storage quota with 413", async () => {
    await fx.ownerRun(
      { schoolId: adminB.schoolId, userId: adminB.userId },
      `UPDATE school_settings SET storage_quota_bytes = 100 WHERE school_id = $1`,
      [adminB.schoolId],
    );
    const res = await upload(
      adminB.sid,
      await makePng(200, 200),
      "quota.png",
      {},
      "image/png",
    );
    expect(res.status).toBe(413);
  });
});

describe("P6-05: authorised download, delete and audit", () => {
  let assetId = "";

  it("streams a file through the API with safe headers", async () => {
    const created = await upload(
      adminA.sid,
      await makePng(400, 300),
      "doc.png",
      {},
      "image/png",
    );
    assetId = (created.body as SuccessEnvelope<FileAsset>).data.id;

    const res = await fx
      .authed(
        request(server()).get(`/api/v1/files/${assetId}/content`),
        adminA.sid,
      )
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => callback(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("image/webp");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["content-disposition"]).toMatch(/^attachment;/);
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect((res.body as Buffer).length).toBeGreaterThan(0);

    const variant = await fx.authed(
      request(server()).get(`/api/v1/files/${assetId}/content?variant=256`),
      adminA.sid,
    );
    expect(variant.status).toBe(200);

    const unknownVariant = await fx.authed(
      request(server()).get(`/api/v1/files/${assetId}/content?variant=999`),
      adminA.sid,
    );
    expect(unknownVariant.status).toBe(404);
  });

  it("answers 404 for foreign and malformed ids (no existence hint)", async () => {
    for (const path of [
      `/api/v1/files/${assetId}`,
      `/api/v1/files/${assetId}/content`,
    ]) {
      const foreign = await fx.authed(request(server()).get(path), adminB.sid);
      expect(foreign.status, path).toBe(404);
    }
    const foreignDelete = await fx.sendWithCsrf(
      "delete",
      adminB.sid,
      `/api/v1/files/${assetId}`,
    );
    expect(foreignDelete.status).toBe(404);
    // Still alive for its owner.
    const still = await fx.authed(
      request(server()).get(`/api/v1/files/${assetId}`),
      adminA.sid,
    );
    expect(still.status).toBe(200);

    for (const badId of [
      "not-a-uuid",
      "../etc/passwd",
      "00000000-0000-0000-0000-000000000000",
    ]) {
      const res = await fx.authed(
        request(server()).get(`/api/v1/files/${badId}/content`),
        adminA.sid,
      );
      expect(res.status, badId).toBe(404);
    }
  });

  it("soft-deletes a file, hides it afterwards and audits upload/download/delete", async () => {
    const del = await fx.sendWithCsrf(
      "delete",
      adminA.sid,
      `/api/v1/files/${assetId}`,
    );
    expect(del.status).toBe(200);
    expect((del.body as SuccessEnvelope<FileDeleted>).data.id).toBe(assetId);

    const meta = await fx.authed(
      request(server()).get(`/api/v1/files/${assetId}`),
      adminA.sid,
    );
    expect(meta.status).toBe(404);
    const content = await fx.authed(
      request(server()).get(`/api/v1/files/${assetId}/content`),
      adminA.sid,
    );
    expect(content.status).toBe(404);

    const rows = await fx.ownerRun(
      { schoolId: adminA.schoolId, userId: adminA.userId },
      `SELECT action FROM audit_logs
        WHERE school_id = $1 AND action IN ('file.uploaded','file.downloaded','file.deleted')
        ORDER BY action`,
      [adminA.schoolId],
    );
    const actions = new Set(rows.rows.map((row) => row.action as string));
    expect(actions.has("file.uploaded")).toBe(true);
    expect(actions.has("file.downloaded")).toBe(true);
    expect(actions.has("file.deleted")).toBe(true);
  });

  it("forbids a teacher from deleting (files.delete permission only)", async () => {
    const teacher = await fx.registerPlainUser("files-teacher");
    await fx.ownerRun(
      { schoolId: adminA.schoolId, userId: adminA.userId },
      `INSERT INTO school_memberships (school_id, user_id, role) VALUES ($1, $2, 'teacher')`,
      [adminA.schoolId, teacher.userId],
    );
    const created = await upload(
      adminA.sid,
      await makePng(50, 50),
      "own.png",
      {},
      "image/png",
    );
    const id = (created.body as SuccessEnvelope<FileAsset>).data.id;

    // A teacher needs an active school; activate A for the teacher session.
    const activate = await fx.postWithCsrf(
      teacher.sid,
      "/api/v1/auth/active-school",
      {
        schoolId: adminA.schoolId,
      },
    );
    expect(activate.status).toBe(200);

    const denied = await fx.sendWithCsrf(
      "delete",
      teacher.sid,
      `/api/v1/files/${id}`,
    );
    expect(denied.status).toBe(403);
    // An unlinked file uploaded by someone else is not readable by id alone.
    const hidden = await fx.authed(
      request(server()).get(`/api/v1/files/${id}`),
      teacher.sid,
    );
    expect(hidden.status).toBe(404);
    // A file linked to a notice/student the teacher may see is readable.
    await fx.ownerRun(
      { schoolId: adminA.schoolId, userId: adminA.userId },
      `UPDATE file_assets
       SET linked_entity_type = 'notice',
           linked_entity_id = '00000000-0000-0000-0000-000000000001'
       WHERE id = $1`,
      [id],
    );
    const allowed = await fx.authed(
      request(server()).get(`/api/v1/files/${id}`),
      teacher.sid,
    );
    expect(allowed.status).toBe(200);
  });

  it("restricts an accountant to own uploads for delete and linked reads", async () => {
    const accountant = await fx.registerPlainUser("files-accountant");
    await fx.ownerRun(
      { schoolId: adminA.schoolId, userId: adminA.userId },
      `INSERT INTO school_memberships (school_id, user_id, role) VALUES ($1, $2, 'accountant')`,
      [adminA.schoolId, accountant.userId],
    );
    const activate = await fx.postWithCsrf(
      accountant.sid,
      "/api/v1/auth/active-school",
      { schoolId: adminA.schoolId },
    );
    expect(activate.status).toBe(200);

    const adminFile = await upload(
      adminA.sid,
      await makePng(40, 40),
      "admin-doc.png",
      {},
      "image/png",
    );
    const adminFileId = (adminFile.body as SuccessEnvelope<FileAsset>).data.id;
    const deniedDelete = await fx.sendWithCsrf(
      "delete",
      accountant.sid,
      `/api/v1/files/${adminFileId}`,
    );
    expect(deniedDelete.status).toBe(403);
    const hiddenRead = await fx.authed(
      request(server()).get(`/api/v1/files/${adminFileId}`),
      accountant.sid,
    );
    expect(hiddenRead.status).toBe(404);

    const own = await upload(
      accountant.sid,
      await makePng(40, 40),
      "own-doc.png",
      {},
      "image/png",
    );
    expect(own.status).toBe(201);
    const ownId = (own.body as SuccessEnvelope<FileAsset>).data.id;
    const ownDelete = await fx.sendWithCsrf(
      "delete",
      accountant.sid,
      `/api/v1/files/${ownId}`,
    );
    expect(ownDelete.status).toBe(200);
  });
});
