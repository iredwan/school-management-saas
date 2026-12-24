import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  AuthMe,
  ErrorEnvelope,
  InvitationCreated,
  InvitationList,
  InvitationPreview,
  SuccessEnvelope,
} from "@sms/contracts";
import { P5Fixture } from "../../test-support/fixture.js";

// P5-04 integration: invitation create/resend/revoke/accept through
// app.find_invitation(token_hash), with expired / used / mismatch cases.

const fx = new P5Fixture();

beforeAll(async () => {
  await fx.start();
});

afterAll(async () => {
  await fx.stop();
});

function server(): Parameters<typeof request>[0] {
  return fx.app.getHttpServer();
}

function tokenFromLastMail(): string {
  const mail = fx.sent.at(-1);
  const match = /accept-invite\?token=([A-Za-z0-9_-]+)/.exec(mail?.text ?? "");
  const token = match?.[1];
  if (token === undefined) throw new Error("no invitation token in mail");
  return token;
}

async function createInvitation(
  adminSid: string,
  email: string,
  role: "school_admin" | "teacher" | "accountant" = "teacher",
): Promise<InvitationCreated> {
  fx.sent.length = 0;
  const res = await fx.postWithCsrf(adminSid, "/api/v1/invitations", {
    email,
    role,
  });
  if (res.status !== 201) {
    throw new Error(`invite failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return (res.body as SuccessEnvelope<InvitationCreated>).data;
}

describe("P5-04: invitation create / list / resend / revoke", () => {
  it("creates an invitation, emails the accept link and lists it", async () => {
    const admin = await fx.registerAdmin("invite-create");
    const email = `invitee-${fx.runId}@example.test`;
    const created = await createInvitation(admin.sid, email, "teacher");
    expect(created.email).toBe(email);
    expect(created.role).toBe("teacher");
    expect(new Date(created.expiresAt).getTime()).toBeGreaterThan(
      Date.now() + 71 * 60 * 60_000,
    );

    const mail = fx.sent.at(-1);
    expect(mail?.to).toBe(email);
    expect(mail?.text).toContain("accept-invite?token=");

    // The token is stored hashed only.
    const rows = await fx.ownerRun(
      { platformMode: true },
      `SELECT token_hash, accepted_at, revoked_at FROM user_invitations WHERE id = $1`,
      [created.id],
    );
    expect(rows.rows[0].accepted_at).toBeNull();
    expect(
      Buffer.from(rows.rows[0].token_hash as Buffer).toString("utf8"),
    ).not.toContain(tokenFromLastMail());

    const list = await fx.authed(
      request(server()).get("/api/v1/invitations"),
      admin.sid,
    );
    expect(list.status).toBe(200);
    const items = (list.body as SuccessEnvelope<InvitationList>).data.items;
    expect(items).toHaveLength(1);
    expect(items[0]?.email).toBe(email);
    expect(items[0]?.invitedByName).toBe("P5 invite-create");

    const audit = await fx.ownerRun(
      { platformMode: true },
      `SELECT summary FROM audit_logs WHERE action = 'invitation.created'
       AND target_id = $1`,
      [created.id],
    );
    expect(audit.rows[0]?.summary).toEqual({ email, role: "teacher" });
  });

  it("refuses duplicates, existing members and non-admin callers", async () => {
    const admin = await fx.registerAdmin("invite-rules");
    const email = `dup-${fx.runId}@example.test`;
    await createInvitation(admin.sid, email, "teacher");

    const duplicate = await fx.postWithCsrf(admin.sid, "/api/v1/invitations", {
      email,
      role: "accountant",
    });
    expect(duplicate.status).toBe(409);
    expect((duplicate.body as ErrorEnvelope).error.code).toBe("CONFLICT");

    const member = await fx.postWithCsrf(admin.sid, "/api/v1/invitations", {
      email: admin.email,
      role: "teacher",
    });
    expect(member.status).toBe(409);

    // Role values outside the school roles and unknown keys are rejected.
    const badRole = await fx.postWithCsrf(admin.sid, "/api/v1/invitations", {
      email: `x-${fx.runId}@example.test`,
      role: "super_admin",
    });
    expect(badRole.status).toBe(422);
    const extraKey = await fx.postWithCsrf(admin.sid, "/api/v1/invitations", {
      email: `y-${fx.runId}@example.test`,
      role: "teacher",
      schoolId: randomUUID(),
    });
    expect(extraKey.status).toBe(422);

    // A teacher lacks users.manage.
    const teacher = await fx.registerPlainUser("invite-teacher");
    await fx.ownerRun(
      { schoolId: admin.schoolId, userId: teacher.userId },
      `INSERT INTO school_memberships (school_id, user_id, role)
       VALUES ($1, $2, 'teacher')`,
      [admin.schoolId, teacher.userId],
    );
    const teacherSid = await fx.loginAs(teacher.email, teacher.password);
    await fx.postWithCsrf(teacherSid, "/api/v1/auth/active-school", {
      schoolId: admin.schoolId,
    });
    const forbidden = await fx.postWithCsrf(teacherSid, "/api/v1/invitations", {
      email: `z-${fx.runId}@example.test`,
      role: "teacher",
    });
    expect(forbidden.status).toBe(403);
    const forbiddenList = await fx.authed(
      request(server()).get("/api/v1/invitations"),
      teacherSid,
    );
    expect(forbiddenList.status).toBe(403);
  });

  it("resends with a fresh token and revokes an invitation", async () => {
    const admin = await fx.registerAdmin("invite-resend");
    const email = `resend-${fx.runId}@example.test`;
    const created = await createInvitation(admin.sid, email, "accountant");
    const firstToken = tokenFromLastMail();

    fx.sent.length = 0;
    const resent = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/invitations/${created.id}/resend`,
      {},
    );
    expect(resent.status).toBe(200);
    const secondToken = tokenFromLastMail();
    expect(secondToken).not.toBe(firstToken);

    // Old token no longer resolves; the new one does.
    const oldPreview = await request(server()).get(
      `/api/v1/invitations/preview?token=${firstToken}`,
    );
    expect(oldPreview.status).toBe(400);
    const newPreview = await request(server()).get(
      `/api/v1/invitations/preview?token=${secondToken}`,
    );
    expect(newPreview.status).toBe(200);
    const preview = (newPreview.body as SuccessEnvelope<InvitationPreview>)
      .data;
    expect(preview.email).toBe(email);
    expect(preview.role).toBe("accountant");
    expect(preview.schoolName).toBe("P5 invite-resend School");

    const revoked = await fx.sendWithCsrf(
      "delete",
      admin.sid,
      `/api/v1/invitations/${created.id}`,
    );
    expect(revoked.status).toBe(200);
    expect((revoked.body as SuccessEnvelope<{ status: string }>).data).toEqual({
      status: "revoked",
    });

    const revokedPreview = await request(server()).get(
      `/api/v1/invitations/preview?token=${secondToken}`,
    );
    expect(revokedPreview.status).toBe(400);
    const resendAfterRevoke = await fx.postWithCsrf(
      admin.sid,
      `/api/v1/invitations/${created.id}/resend`,
      {},
    );
    expect(resendAfterRevoke.status).toBe(409);

    const unknown = await fx.sendWithCsrf(
      "delete",
      admin.sid,
      `/api/v1/invitations/${randomUUID()}`,
    );
    expect(unknown.status).toBe(404);
  });
});

describe("P5-04: invitation acceptance", () => {
  it("accepts for the matching email, creates the membership and is single-use", async () => {
    const admin = await fx.registerAdmin("invite-accept");
    const email = `accept-${fx.runId}@example.test`;
    const created = await createInvitation(admin.sid, email, "teacher");
    const token = tokenFromLastMail();

    const invitee = await fx.registerPlainUser("accept-invitee", { email });
    const res = await fx.postWithCsrf(
      invitee.sid,
      "/api/v1/invitations/accept",
      {
        token,
      },
    );
    expect(res.status).toBe(200);
    const me = (res.body as SuccessEnvelope<AuthMe>).data;
    const joined = me.memberships.find((m) => m.schoolId === admin.schoolId);
    expect(joined?.role).toBe("teacher");
    expect(joined?.status).toBe("active");

    const rows = await fx.ownerRun(
      { platformMode: true },
      `SELECT role, status FROM school_memberships
       WHERE school_id = $1 AND user_id = $2`,
      [admin.schoolId, invitee.userId],
    );
    expect(rows.rows[0]).toEqual({ role: "teacher", status: "active" });

    // Single-use: replaying the token fails.
    const replay = await fx.postWithCsrf(
      invitee.sid,
      "/api/v1/invitations/accept",
      { token },
    );
    expect(replay.status).toBe(400);
    expect((replay.body as ErrorEnvelope).error.code).toBe("VALIDATION_ERROR");
    expect(
      (replay.body as ErrorEnvelope).error.fieldErrors?.token,
    ).toBeDefined();

    const audit = await fx.ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM audit_logs
       WHERE action = 'invitation.accepted' AND target_id = $1`,
      [created.id],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it("rejects email mismatch, expired tokens and role injection", async () => {
    const admin = await fx.registerAdmin("invite-checks");
    const invitedEmail = `mismatch-target-${fx.runId}@example.test`;
    await createInvitation(admin.sid, invitedEmail, "teacher");
    const token = tokenFromLastMail();

    const other = await fx.registerPlainUser("mismatch-other");
    const mismatch = await fx.postWithCsrf(
      other.sid,
      "/api/v1/invitations/accept",
      { token },
    );
    expect(mismatch.status).toBe(403);
    expect((mismatch.body as ErrorEnvelope).error.message).toBe(
      "This invitation is for another email.",
    );

    // Role injection is impossible: the schema is strict.
    const injected = await fx.postWithCsrf(
      other.sid,
      "/api/v1/invitations/accept",
      { token, role: "school_admin" },
    );
    expect(injected.status).toBe(422);

    // Expired token → 400 with a token field error.
    const invited = await fx.registerPlainUser("expired-invitee", {
      email: invitedEmail,
    });
    const expired = await fx.ownerRun(
      { schoolId: admin.schoolId },
      `UPDATE user_invitations SET expires_at = now() - interval '1 hour'
       WHERE email = $1 AND accepted_at IS NULL AND revoked_at IS NULL`,
      [invitedEmail],
    );
    expect(expired.rowCount).toBe(1);
    const expiredRes = await fx.postWithCsrf(
      invited.sid,
      "/api/v1/invitations/accept",
      { token },
    );
    expect(expiredRes.status).toBe(400);
    expect(
      (expiredRes.body as ErrorEnvelope).error.fieldErrors?.token,
    ).toBeDefined();

    // Unknown token → 400 as well (no existence hint).
    const bogus = await fx.postWithCsrf(
      invited.sid,
      "/api/v1/invitations/accept",
      { token: "unknown-invitation-token-0000000000" },
    );
    expect(bogus.status).toBe(400);
  });
});
