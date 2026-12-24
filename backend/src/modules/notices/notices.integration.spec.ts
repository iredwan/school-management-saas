import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  Notice,
  NoticeFeed,
  NoticeList,
  SuccessEnvelope,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";
import { NoticePublishService } from "../../scheduler/notice-publish.service.js";

// P12-02 integration: notice CRUD, optimistic version, publish/schedule,
// audience-authorised cursor feed (identical timestamps included) and
// attachment linking via file_assets.

const fx = new P5Fixture();

beforeAll(async () => {
  await fx.start();
});

afterAll(async () => {
  await fx.stop();
});

function data<T>(res: request.Response): T {
  return (res.body as SuccessEnvelope<T>).data;
}

interface Structure {
  yearId: string;
  classAId: string;
  classBId: string;
  sectionAId: string;
}

async function createStructure(sid: string, label: string): Promise<Structure> {
  const year = await fx.postWithCsrf(sid, "/api/v1/academic-years", {
    name: `Notice Year ${label}`,
    startsOn: "2026-01-01",
    endsOn: "2026-12-31",
  });
  const classA = await fx.postWithCsrf(sid, "/api/v1/classes", {
    name: `Class 6 ${label}`,
    code: `N6${label}`,
  });
  const classB = await fx.postWithCsrf(sid, "/api/v1/classes", {
    name: `Class 7 ${label}`,
    code: `N7${label}`,
  });
  const classAId = data<{ id: string }>(classA).id;
  const sectionA = await fx.postWithCsrf(sid, "/api/v1/sections", {
    classId: classAId,
    name: "A",
    capacity: 40,
  });
  return {
    yearId: data<{ id: string }>(year).id,
    classAId,
    classBId: data<{ id: string }>(classB).id,
    sectionAId: data<{ id: string }>(sectionA).id,
  };
}

let adminSid = "";
let adminUserId = "";
let adminSchoolId = "";
let otherAdminSid = "";
let otherSchoolId = "";
let teacherSid = "";
let accountantSid = "";
let structure: Structure;
let financeNoticeId = "";

async function addMember(
  label: string,
  role: "teacher" | "accountant",
): Promise<{ sid: string; userId: string }> {
  const user = await fx.registerPlainUser(label);
  await fx.ownerRun(
    { schoolId: adminSchoolId, userId: user.userId },
    `INSERT INTO school_memberships (school_id, user_id, role)
     VALUES ($1, $2, $3)`,
    [adminSchoolId, user.userId, role],
  );
  const sid = await fx.loginAs(user.email, user.password);
  await fx.postWithCsrf(sid, "/api/v1/auth/active-school", {
    schoolId: adminSchoolId,
  });
  return { sid, userId: user.userId };
}

async function publishNotice(
  sid: string,
  body: Record<string, unknown>,
): Promise<Notice> {
  const created = await fx.postWithCsrf(sid, "/api/v1/notices", body);
  expect(created.status).toBe(201);
  const id = data<Notice>(created).id;
  const published = await fx.postWithCsrf(
    sid,
    `/api/v1/notices/${id}/publish`,
    {},
  );
  expect(published.status).toBe(201);
  return data<Notice>(published);
}

beforeAll(async () => {
  const admin = await fx.registerAdmin("p12-notices");
  adminSid = admin.sid;
  adminUserId = admin.userId;
  adminSchoolId = admin.schoolId;
  structure = await createStructure(adminSid, fx.runId);

  const other = await fx.registerAdmin("p12-notices-other");
  otherAdminSid = other.sid;
  otherSchoolId = other.schoolId;

  const teacher = await addMember("notices-teacher", "teacher");
  teacherSid = teacher.sid;
  const teacherProfile = await fx.postWithCsrf(adminSid, "/api/v1/teachers", {
    employeeCode: `NT-${fx.runId}`,
    fullName: "Notice Class Teacher",
    userId: teacher.userId,
  });
  const teacherId = data<{ id: string }>(teacherProfile).id;
  const assignment = await fx.postWithCsrf(
    adminSid,
    `/api/v1/teachers/${teacherId}/assignments`,
    {
      academicYearId: structure.yearId,
      classId: structure.classAId,
      sectionId: structure.sectionAId,
      isClassTeacher: true,
    },
  );
  expect([200, 201]).toContain(assignment.status);

  const accountant = await addMember("notices-accountant", "accountant");
  accountantSid = accountant.sid;

  const finance = await publishNotice(adminSid, {
    title: "Accountant-only memo",
    body: "Internal finance memo",
    audienceType: "roles",
    audienceRoles: ["accountant"],
  });
  financeNoticeId = finance.id;
});

describe("P12-02 notice API", () => {
  it("creates a draft, updates with optimistic version and publishes", async () => {
    const created = await fx.postWithCsrf(adminSid, "/api/v1/notices", {
      title: "Sports day",
      body: "**Practice** starts at 9am",
      audienceType: "all",
      isPinned: true,
    });
    expect(created.status).toBe(201);
    const notice = data<Notice>(created);
    expect(notice.status).toBe("draft");
    expect(notice.version).toBe(1);

    const updated = await fx.sendWithCsrf(
      "patch",
      adminSid,
      `/api/v1/notices/${notice.id}`,
      { version: 1, title: "Sports day (updated)" },
    );
    expect(updated.status).toBe(200);
    expect(data<Notice>(updated).title).toBe("Sports day (updated)");
    expect(data<Notice>(updated).version).toBe(2);

    const stale = await fx.sendWithCsrf(
      "patch",
      adminSid,
      `/api/v1/notices/${notice.id}`,
      { version: 1, title: "Stale write" },
    );
    expect(stale.status).toBe(409);

    const published = await fx.postWithCsrf(
      adminSid,
      `/api/v1/notices/${notice.id}/publish`,
      {},
    );
    expect(published.status).toBe(201);
    expect(data<Notice>(published).status).toBe("published");
    expect(data<Notice>(published).publishedAt).not.toBeNull();

    const republish = await fx.postWithCsrf(
      adminSid,
      `/api/v1/notices/${notice.id}/publish`,
      {},
    );
    expect(republish.status).toBe(409);
  });

  it("delivers role- and class-targeted notices only to authorised readers", async () => {
    const roleNotice = await publishNotice(adminSid, {
      title: "Teachers meeting",
      body: "Staff room at 4pm",
      audienceType: "roles",
      audienceRoles: ["teacher"],
    });
    const classNotice = await publishNotice(adminSid, {
      title: "Class 6 homework",
      body: "Read chapter 2",
      audienceType: "classes",
      audienceClassIds: [structure.classAId],
    });
    const allNotice = await publishNotice(adminSid, {
      title: "School holiday",
      body: "Closed tomorrow",
      audienceType: "all",
    });
    const otherClassNotice = await publishNotice(adminSid, {
      title: "Class 7 trip",
      body: "Museum visit",
      audienceType: "classes",
      audienceClassIds: [structure.classBId],
    });

    const teacherFeed = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/notices/feed?limit=50"),
      teacherSid,
    );
    expect(teacherFeed.status).toBe(200);
    const teacherIds = data<NoticeFeed>(teacherFeed).items.map((n) => n.id);
    expect(teacherIds).toContain(roleNotice.id);
    expect(teacherIds).toContain(classNotice.id);
    expect(teacherIds).toContain(allNotice.id);
    expect(teacherIds).not.toContain(otherClassNotice.id);
    expect(teacherIds).not.toContain(financeNoticeId);

    const accountantFeed = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/notices/feed?limit=50"),
      accountantSid,
    );
    expect(accountantFeed.status).toBe(200);
    const accountantIds = data<NoticeFeed>(accountantFeed).items.map(
      (n) => n.id,
    );
    expect(accountantIds).toContain(financeNoticeId);
    expect(accountantIds).toContain(allNotice.id);
    expect(accountantIds).not.toContain(roleNotice.id);
    expect(accountantIds).not.toContain(classNotice.id);
    expect(accountantIds).not.toContain(otherClassNotice.id);

    // A reader cannot open a notice addressed to another audience.
    const hidden = await fx.authed(
      request(fx.app.getHttpServer()).get(`/api/v1/notices/${financeNoticeId}`),
      teacherSid,
    );
    expect(hidden.status).toBe(404);

    // School Admins manage every audience (including class-targeted).
    const adminFeed = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/notices/feed?limit=50"),
      adminSid,
    );
    expect(adminFeed.status).toBe(200);
    expect(data<NoticeFeed>(adminFeed).items.map((n) => n.id)).toContain(
      otherClassNotice.id,
    );
  });

  it("keeps cursor pagination stable when published timestamps are identical", async () => {
    const ids: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const notice = await publishNotice(adminSid, {
        title: `Tie notice ${index}`,
        body: "Same timestamp",
        audienceType: "all",
      });
      ids.push(notice.id);
    }
    const sameInstant = "2026-06-01T10:00:00.000Z";
    await fx.ownerRun(
      { schoolId: adminSchoolId, userId: adminUserId },
      `UPDATE notices SET published_at = $1 WHERE id = ANY($2::uuid[])`,
      [sameInstant, ids],
    );

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 30; page += 1) {
      const qs =
        cursor === null
          ? "/api/v1/notices/feed?limit=2"
          : `/api/v1/notices/feed?limit=2&cursor=${encodeURIComponent(cursor)}`;
      const res = await fx.authed(
        request(fx.app.getHttpServer()).get(qs),
        adminSid,
      );
      expect(res.status).toBe(200);
      const feed = data<NoticeFeed>(res);
      for (const item of feed.items) seen.push(item.id);
      cursor = feed.nextCursor;
      if (cursor === null) break;
    }
    expect(cursor).toBeNull();
    expect(new Set(seen).size).toBe(seen.length);
    for (const id of ids) expect(seen.filter((x) => x === id)).toHaveLength(1);
  });

  it("schedules a future notice and the scheduler publishes it when due", async () => {
    const created = await fx.postWithCsrf(adminSid, "/api/v1/notices", {
      title: "Scheduled announcement",
      body: "Publishes later",
      audienceType: "all",
    });
    const id = data<Notice>(created).id;
    const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const scheduled = await fx.postWithCsrf(
      adminSid,
      `/api/v1/notices/${id}/publish`,
      { publishAt: future },
    );
    expect(scheduled.status).toBe(201);
    expect(data<Notice>(scheduled).status).toBe("scheduled");

    const beforeDue = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/notices/feed?limit=50"),
      adminSid,
    );
    expect(data<NoticeFeed>(beforeDue).items.map((n) => n.id)).not.toContain(
      id,
    );

    // Make it due and run the scheduler job once.
    await fx.ownerRun(
      { schoolId: adminSchoolId, userId: adminUserId },
      `UPDATE notices SET publish_at = now() - interval '1 minute' WHERE id = $1`,
      [id],
    );
    const scheduler = fx.app.get(NoticePublishService);
    const outcome = await scheduler.runOnce();
    expect(outcome.ran).toBe(true);
    expect(outcome.published).toBeGreaterThanOrEqual(1);

    const detail = await fx.authed(
      request(fx.app.getHttpServer()).get(`/api/v1/notices/${id}`),
      adminSid,
    );
    expect(detail.status).toBe(200);
    expect(data<Notice>(detail).status).toBe("published");
  });

  it("links and unlinks attachments via file_assets; foreign files are 404", async () => {
    const created = await fx.postWithCsrf(adminSid, "/api/v1/notices", {
      title: "Notice with attachment",
      body: "See attached PDF",
      audienceType: "all",
    });
    const id = data<Notice>(created).id;

    const fileA = await fx.ownerRun(
      { schoolId: adminSchoolId, userId: adminUserId },
      `INSERT INTO file_assets
         (school_id, storage_key, original_name, mime_type, bytes, checksum_sha256, kind, status, uploaded_by)
       VALUES ($1, $2, 'schedule.pdf', 'application/pdf', 2048, $3, 'notice_attachment', 'ready', $4)
       RETURNING id`,
      [
        adminSchoolId,
        `notice-attach-${fx.runId}`,
        Buffer.from(`attach-${fx.runId}`),
        adminUserId,
      ],
    );
    const fileId = fileA.rows[0].id as string;

    const attached = await fx.postWithCsrf(
      adminSid,
      `/api/v1/notices/${id}/attachments`,
      { fileId },
    );
    expect(attached.status).toBe(201);
    expect(data<Notice>(attached).attachments).toHaveLength(1);
    expect(data<Notice>(attached).attachments[0]?.id).toBe(fileId);

    const detached = await fx.sendWithCsrf(
      "delete",
      adminSid,
      `/api/v1/notices/${id}/attachments/${fileId}`,
    );
    expect(detached.status).toBe(200);
    expect(data<Notice>(detached).attachments).toHaveLength(0);

    const foreign = await fx.ownerRun(
      { schoolId: otherSchoolId, userId: adminUserId },
      `INSERT INTO file_assets
         (school_id, storage_key, original_name, mime_type, bytes, checksum_sha256, kind, status, uploaded_by)
       VALUES ($1, $2, 'other.pdf', 'application/pdf', 2048, $3, 'notice_attachment', 'ready', $4)
       RETURNING id`,
      [
        otherSchoolId,
        `notice-attach-other-${fx.runId}`,
        Buffer.from(`attach-other-${fx.runId}`),
        adminUserId,
      ],
    );
    const foreignId = foreign.rows[0].id as string;
    const rejected = await fx.postWithCsrf(
      adminSid,
      `/api/v1/notices/${id}/attachments`,
      { fileId: foreignId },
    );
    expect(rejected.status).toBe(404);
  });

  it("enforces publish permission and tenant isolation", async () => {
    const teacherCreate = await fx.postWithCsrf(teacherSid, "/api/v1/notices", {
      title: "Nope",
      body: "Not allowed",
      audienceType: "all",
    });
    expect(teacherCreate.status).toBe(403);

    const teacherList = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/notices"),
      teacherSid,
    );
    expect(teacherList.status).toBe(403);

    const adminList = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/notices"),
      adminSid,
    );
    expect(adminList.status).toBe(200);
    expect(data<NoticeList>(adminList).totalItems).toBeGreaterThan(0);

    const otherPublished = await publishNotice(otherAdminSid, {
      title: "Other school notice",
      body: "Should never leak",
      audienceType: "all",
    });

    const crossTenant = await fx.authed(
      request(fx.app.getHttpServer()).get(
        `/api/v1/notices/${otherPublished.id}`,
      ),
      adminSid,
    );
    expect(crossTenant.status).toBe(404);

    const feed = await fx.authed(
      request(fx.app.getHttpServer()).get("/api/v1/notices/feed?limit=50"),
      adminSid,
    );
    expect(data<NoticeFeed>(feed).items.map((n) => n.id)).not.toContain(
      otherPublished.id,
    );
  });
});
