import request from "supertest";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ErrorEnvelope, FileAsset, SuccessEnvelope } from "@sms/contracts";
import type { Student } from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P8-04 integration: linking an uploaded file as a student photo through the
// real pipeline. A file of another tenant answers 404 (RLS hides it and the
// composite FK (school_id, photo_file_id) makes such a link impossible).

const fx = new P5Fixture();
let adminA: Awaited<ReturnType<P5Fixture["registerAdmin"]>>;
let adminB: Awaited<ReturnType<P5Fixture["registerAdmin"]>>;

function server(): Parameters<typeof request>[0] {
  return fx.app.getHttpServer();
}

async function upload(
  sid: string,
  buffer: Buffer,
  filename: string,
  contentType: string,
): Promise<{ status: number; body: unknown }> {
  const res = await request(server())
    .post("/api/v1/files")
    .set("Cookie", `sms_csrf=${fx.csrfValue}; sms_sid=${sid}`)
    .set("X-CSRF-Token", fx.csrfValue)
    .set("X-Forwarded-For", fx.nextIp())
    .field("kind", "profile_photo")
    .attach("file", buffer, { filename, contentType });
  return { status: res.status, body: res.body };
}

async function makePng(): Promise<Buffer> {
  return sharp({
    create: {
      width: 200,
      height: 200,
      channels: 3,
      background: { r: 40, g: 130, b: 200 },
    },
  })
    .png()
    .toBuffer();
}

beforeAll(async () => {
  await fx.start();
  adminA = await fx.registerAdmin("photo-a");
  adminB = await fx.registerAdmin("photo-b");
});

afterAll(async () => {
  await fx.stop();
});

describe("P8-04: student photo link", () => {
  it("links an uploaded image as the photo and rejects another tenant's file", async () => {
    const created = await fx.postWithCsrf(adminA.sid, "/api/v1/students", {
      fullName: "Photo Student",
    });
    expect(created.status).toBe(201);
    const student = (created.body as SuccessEnvelope<Student>).data;

    const uploaded = await upload(
      adminA.sid,
      await makePng(),
      "avatar.png",
      "image/png",
    );
    expect(uploaded.status).toBe(201);
    const file = (uploaded.body as SuccessEnvelope<FileAsset>).data;

    const linked = await fx.postWithCsrf(
      adminA.sid,
      `/api/v1/students/${student.id}/photo`,
      { fileId: file.id },
    );
    expect(linked.status).toBe(200);
    const afterLink = (linked.body as SuccessEnvelope<Student>).data;
    expect(afterLink.photoFileId).toBe(file.id);

    // The audit trail records the photo update.
    const audit = await fx.ownerRun(
      { schoolId: adminA.schoolId, userId: adminA.userId },
      `SELECT action FROM audit_logs WHERE school_id = $1 AND action = 'student.photo_updated'`,
      [adminA.schoolId],
    );
    expect(audit.rows.length).toBeGreaterThanOrEqual(1);

    // A non-image file is rejected with a field error.
    const pdf = await upload(
      adminA.sid,
      Buffer.from(
        "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n",
        "latin1",
      ),
      "doc.pdf",
      "application/pdf",
    );
    expect(pdf.status).toBe(201);
    const pdfFile = (pdf.body as SuccessEnvelope<FileAsset>).data;
    const notImage = await fx.postWithCsrf(
      adminA.sid,
      `/api/v1/students/${student.id}/photo`,
      { fileId: pdfFile.id },
    );
    expect(notImage.status).toBe(422);
    expect(
      (notImage.body as ErrorEnvelope).error.fieldErrors?.fileId,
    ).toBeTruthy();

    // Another tenant cannot see the file: 404 (no existence hint).
    const foreignStudent = await fx.postWithCsrf(
      adminB.sid,
      "/api/v1/students",
      {
        fullName: "Foreign Student",
      },
    );
    const foreignStudentId = (foreignStudent.body as SuccessEnvelope<Student>)
      .data.id;
    const crossTenant = await fx.postWithCsrf(
      adminB.sid,
      `/api/v1/students/${foreignStudentId}/photo`,
      { fileId: file.id },
    );
    expect(crossTenant.status).toBe(404);

    // Unknown student id → 404.
    const missing = await fx.postWithCsrf(
      adminA.sid,
      `/api/v1/students/${crypto.randomUUID()}/photo`,
      { fileId: file.id },
    );
    expect(missing.status).toBe(404);
  });
});
