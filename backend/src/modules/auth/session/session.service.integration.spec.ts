import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testConfig } from "../../../config/test-config.js";
import {
  PrismaService,
  buildPrismaClientOptions,
} from "../../../database/prisma.service.js";
import { AuthRepository } from "../auth.repository.js";
import { generateCsrfToken } from "./session-cookie.js";
import {
  hashCsrfSecret,
  hashSessionToken,
  REMEMBER_ME_TTL_HOURS,
  SessionService,
} from "./session.service.js";

// P3-05 integration: session lifecycle against real PostgreSQL as sms_app
// (global table auth_sessions). Needs SMS_APP_DATABASE_URL.

const here = import.meta.dirname ?? new URL(".", import.meta.url).pathname;
const envPath = `${here}/../../../../../.env`;
if (existsSync(envPath)) process.loadEnvFile(envPath);

const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!appUrl) {
  throw new Error(
    "SMS_APP_DATABASE_URL must be set for the session integration tests",
  );
}

const config = testConfig();
const runId = randomUUID().slice(0, 8);

let service: PrismaService;
let repo: AuthRepository;
let sessions: SessionService;
let userId = "";

const csrfToken = "csrf-token-" + "for-tests";

beforeAll(async () => {
  service = new PrismaService(
    buildPrismaClientOptions({ DATABASE_URL: appUrl }),
  );
  repo = new AuthRepository(service);
  sessions = new SessionService(config, repo);
  const user = await service.user.create({
    data: { email: `p305-${runId}@example.test`, name: "P305 User" },
  });
  userId = user.id;
});

afterAll(async () => {
  await service.$disconnect();
});

describe("P3-05: SessionService", () => {
  it("creates a session storing only token and CSRF hashes", async () => {
    const created = await sessions.create({
      userId,
      ip: "127.0.0.1",
      userAgent: "x".repeat(300),
      csrfToken,
    });
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const row = await repo.findSessionById(created.session.id);
    expect(row).not.toBeNull();
    expect(
      Buffer.from(row?.tokenHash ?? new Uint8Array()).equals(
        hashSessionToken(created.token),
      ),
    ).toBe(true);
    expect(
      Buffer.from(row?.tokenHash ?? new Uint8Array()).toString("utf8"),
    ).not.toContain(created.token);
    expect(
      Buffer.from(row?.csrfSecretHash ?? new Uint8Array()).equals(
        hashCsrfSecret(csrfToken),
      ),
    ).toBe(true);
    expect(row?.userAgent).toHaveLength(200);
    expect(row?.ip).toBe("127.0.0.1");
    const absoluteHours =
      ((row?.absoluteExpiresAt.getTime() ?? 0) - Date.now()) / 3600_000;
    expect(absoluteHours).toBeGreaterThan(11.5);
    expect(absoluteHours).toBeLessThanOrEqual(12);
    const idleMinutes =
      ((row?.idleExpiresAt.getTime() ?? 0) - Date.now()) / 60_000;
    expect(idleMinutes).toBeGreaterThan(59);
    expect(idleMinutes).toBeLessThanOrEqual(60);
  });

  it("extends remember-me absolute expiry to 14 days", async () => {
    const created = await sessions.create({
      userId,
      csrfToken,
      rememberMe: true,
    });
    const absoluteHours =
      (created.session.absoluteExpiresAt.getTime() - Date.now()) / 3600_000;
    expect(absoluteHours).toBeGreaterThan(REMEMBER_ME_TTL_HOURS - 1);
    expect(absoluteHours).toBeLessThanOrEqual(REMEMBER_ME_TTL_HOURS);
    expect(created.maxAgeMs).toBe(REMEMBER_ME_TTL_HOURS * 3600_000);
  });

  it("validates a live session, rejects unknown tokens, slides idle once per minute", async () => {
    const created = await sessions.create({ userId, csrfToken });
    const validated = await sessions.validate(created.token);
    expect(validated?.user.id).toBe(userId);
    expect(validated?.session.id).toBe(created.session.id);

    expect(await sessions.validate("unknown-token-value")).toBeNull();
    expect(await sessions.validate("")).toBeNull();

    // Slide: backdate lastSeenAt by 2 minutes while idle expiry is still valid.
    const twoMinAgo = new Date(Date.now() - 2 * 60_000);
    await repo.updateSession(created.session.id, {
      lastSeenAt: twoMinAgo,
      idleExpiresAt: new Date(Date.now() + 50 * 60_000),
    });
    const slid = await sessions.validate(created.token);
    expect(slid?.session.lastSeenAt.getTime()).toBeGreaterThan(
      twoMinAgo.getTime() + 60_000,
    );
    const idleAfterSlide =
      (slid?.session.idleExpiresAt.getTime() ?? 0) - Date.now();
    expect(idleAfterSlide).toBeGreaterThan(59 * 60_000);

    // Second immediate validation is throttled (no write).
    const before = (await repo.findSessionById(created.session.id))?.lastSeenAt;
    await sessions.validate(created.token);
    const after = (await repo.findSessionById(created.session.id))?.lastSeenAt;
    expect(after?.getTime()).toBe(before?.getTime());
  });

  it("rejects idle-expired and absolute-expired sessions", async () => {
    const idle = await sessions.create({ userId, csrfToken });
    await repo.updateSession(idle.session.id, {
      idleExpiresAt: new Date(Date.now() - 1000),
    });
    expect(await sessions.validate(idle.token)).toBeNull();

    const absolute = await sessions.create({ userId, csrfToken });
    await repo.updateSession(absolute.session.id, {
      absoluteExpiresAt: new Date(Date.now() - 1000),
    });
    expect(await sessions.validate(absolute.token)).toBeNull();
  });

  it("rejects sessions of disabled users", async () => {
    const disabled = await service.user.create({
      data: {
        email: `p305-disabled-${runId}@example.test`,
        name: "Disabled User",
        status: "disabled",
      },
    });
    const created = await sessions.create({
      userId: disabled.id,
      csrfToken,
    });
    expect(await sessions.validate(created.token)).toBeNull();
  });

  it("revokes one session, all others, and lists active sessions", async () => {
    const otherUser = await service.user.create({
      data: { email: `p305-list-${runId}@example.test`, name: "List User" },
    });
    const s1 = await sessions.create({ userId: otherUser.id, csrfToken });
    const s2 = await sessions.create({ userId: otherUser.id, csrfToken });
    const s3 = await sessions.create({ userId: otherUser.id, csrfToken });

    const listed = await sessions.listActiveSessions(otherUser.id);
    expect(listed.map((s) => s.id).sort()).toEqual(
      [s1.session.id, s2.session.id, s3.session.id].sort(),
    );
    const info = sessions.toSessionInfo(s1.session, s1.session.id);
    expect(info.current).toBe(true);
    expect(sessions.toSessionInfo(s2.session, s1.session.id).current).toBe(
      false,
    );
    // cross-user lookup does not leak
    expect(await sessions.findSessionForUser(s1.session.id, userId)).toBeNull();
    expect(
      await sessions.findSessionForUser(s1.session.id, otherUser.id),
    ).not.toBeNull();

    // revoke one
    expect(await sessions.revokeSession(s1.session.id, "logout")).toBe(1);
    expect(await sessions.validate(s1.token)).toBeNull();
    // revoke one is idempotent
    expect(await sessions.revokeSession(s1.session.id, "logout")).toBe(0);

    // revoke all others, keeping s2
    const revoked = await sessions.revokeAllForUser(
      otherUser.id,
      "password_change",
      s2.session.id,
    );
    expect(revoked).toBe(1); // s3 (s1 already revoked)
    expect(await sessions.validate(s2.token)).not.toBeNull();
    expect(await sessions.validate(s3.token)).toBeNull();
    const s3row = await repo.findSessionById(s3.session.id);
    expect(s3row?.revokedReason).toBe("password_change");
  });

  it("marks password re-authentication on the session", async () => {
    const created = await sessions.create({ userId, csrfToken });
    expect(created.session.reauthAt).toBeNull();
    const before = new Date();
    const updated = await sessions.markReauthenticated(created.session.id);
    expect(updated.reauthAt).not.toBeNull();
    expect(updated.reauthAt?.getTime()).toBeGreaterThanOrEqual(
      before.getTime() - 1000,
    );
  });

  it("uses independently generated CSRF tokens per session", () => {
    expect(generateCsrfToken()).not.toBe(generateCsrfToken());
  });
});
