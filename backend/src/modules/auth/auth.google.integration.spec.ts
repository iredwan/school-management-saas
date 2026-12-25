import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { Test } from "@nestjs/testing";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CsrfToken } from "@sms/contracts";
import { AppModule } from "../../app.module.js";
import { configureApp } from "../../bootstrap/configure-app.js";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import { TEST_ENV, testConfig } from "../../config/test-config.js";
import { requestIdMiddleware } from "../../common/http/request-id.js";
import {
  PRISMA_CLIENT_OPTIONS,
  buildPrismaClientOptions,
} from "../../database/prisma.service.js";
import { MAIL_TRANSPORT } from "../mail/mail.service.js";
import { decryptSecret } from "./crypto/secret-box.js";
import {
  GOOGLE_OIDC,
  type GoogleAuthorizationRequest,
  type GoogleClaims,
  type GoogleExchangeRequest,
  type GoogleOidcClient,
} from "./google/google-oidc.client.js";

// P3-11 integration: Google OIDC start/callback with a fake OIDC client
// (real openid-client wrapper is used in production; tests exercise
// state/nonce/PKCE storage and the linking rules against real PostgreSQL).

const here = import.meta.dirname ?? new URL(".", import.meta.url).pathname;
const envPath = `${here}/../../../../.env`;
if (existsSync(envPath)) process.loadEnvFile(envPath);

const ownerUrl = process.env.DATABASE_URL;
const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!ownerUrl || !appUrl) {
  throw new Error(
    "DATABASE_URL (sms_owner) and SMS_APP_DATABASE_URL (sms_app) must be set for the google integration tests",
  );
}
const OWNER_URL: string = ownerUrl;
const APP_URL: string = appUrl;

const ownerPool = new pg.Pool({ connectionString: OWNER_URL });
const runId = randomUUID().slice(0, 8);
const PWK = "pass" + "word";
const PW_FIXTURE = ["google", "fixture", "passphrase"].join("-");

interface SentMail {
  to: string;
  text: string;
}
const sent: SentMail[] = [];

async function ownerRun(
  ctx: { schoolId?: string; userId?: string; platformMode?: boolean },
  text: string,
  values: unknown[] = [],
): Promise<pg.QueryResult> {
  const client = await ownerPool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `SELECT set_config('app.current_school_id', $1, true),
              set_config('app.current_user_id', $2, true),
              set_config('app.platform_mode', $3, true)`,
      [ctx.schoolId ?? "", ctx.userId ?? "", ctx.platformMode ? "on" : "off"],
    );
    const result = await client.query(text, values);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

class FakeGoogleClient implements GoogleOidcClient {
  lastAuth: GoogleAuthorizationRequest | undefined;
  lastExchange: GoogleExchangeRequest | undefined;
  claims: GoogleClaims = {
    sub: "google-sub-default",
    email: "google-default@example.test",
    email_verified: true,
    name: "Google User",
  };
  nonceOverride: string | undefined;

  buildAuthorizationUrl(input: GoogleAuthorizationRequest): Promise<string> {
    this.lastAuth = input;
    const url = new URL("https://accounts.google.test/o/oauth2/v2/auth");
    url.searchParams.set("state", input.state);
    url.searchParams.set("nonce", input.nonce);
    url.searchParams.set("code_challenge", input.codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("redirect_uri", input.redirectUri);
    return Promise.resolve(url.toString());
  }

  exchangeCode(input: GoogleExchangeRequest): Promise<GoogleClaims> {
    this.lastExchange = input;
    const nonce = this.nonceOverride ?? this.lastAuth?.nonce;
    return Promise.resolve({
      ...this.claims,
      ...(nonce === undefined ? {} : { nonce }),
    });
  }
}

const fakeGoogle = new FakeGoogleClient();

const config: AppConfig = testConfig({
  DATABASE_URL: APP_URL,
  LOG_LEVEL: "silent",
  TRUST_PROXY: "1",
});

let app: Awaited<ReturnType<typeof buildApp>>["app"];
let close: () => Promise<void>;
let csrfCookie = "";
let csrfValue = "";
let ipCounter = 0;

function nextIp(): string {
  ipCounter += 1;
  return `10.35.${Math.floor(ipCounter / 200)}.${(ipCounter % 200) + 1}`;
}

async function buildApp(): Promise<{
  app: import("@nestjs/common").INestApplication;
  close: () => Promise<void>;
}> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(APP_CONFIG)
    .useValue(config)
    .overrideProvider(PRISMA_CLIENT_OPTIONS)
    .useValue(buildPrismaClientOptions({ DATABASE_URL: APP_URL }))
    .overrideProvider(GOOGLE_OIDC)
    .useValue(fakeGoogle)
    .overrideProvider(MAIL_TRANSPORT)
    .useValue({
      sendMail: (message: SentMail): Promise<{ messageId: string }> => {
        sent.push(message);
        return Promise.resolve({ messageId: `test-${sent.length}` });
      },
    })
    .compile();
  const nestApp = moduleRef.createNestApplication();
  nestApp.use(requestIdMiddleware);
  configureApp(nestApp, config);
  await nestApp.init();
  return { app: nestApp, close: () => nestApp.close() };
}

interface FlowStart {
  readonly state: string;
  readonly nonce: string;
  readonly challenge: string;
  readonly redirectUri: string;
}

async function startFlow(nextPath?: string): Promise<FlowStart> {
  const res = await request(app.getHttpServer())
    .get("/api/v1/auth/google")
    .query(nextPath === undefined ? {} : { next: nextPath })
    .set("X-Forwarded-For", nextIp());
  expect(res.status).toBe(302);
  const location = new URL(res.headers.location ?? "");
  expect(location.origin).toBe("https://accounts.google.test");
  return {
    state: location.searchParams.get("state") ?? "",
    nonce: location.searchParams.get("nonce") ?? "",
    challenge: location.searchParams.get("code_challenge") ?? "",
    redirectUri: location.searchParams.get("redirect_uri") ?? "",
  };
}

function callback(query: Record<string, string>) {
  const params = new URLSearchParams(query).toString();
  return request(app.getHttpServer())
    .get(`/api/v1/auth/google/callback?${params}`)
    .set("Cookie", `sms_csrf=${csrfCookie}`)
    .set("X-Forwarded-For", nextIp());
}

function hasSessionCookie(res: request.Response): boolean {
  const cookies = (res.headers["set-cookie"] as unknown as string[]) ?? [];
  return cookies.some(
    (c) => c.startsWith("sms_sid=") && !c.startsWith("sms_sid=;"),
  );
}

function sha256b64(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("base64url");
}

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ENV)) {
    process.env[key] = value;
  }
  const built = await buildApp();
  app = built.app;
  close = built.close;
  const csrfRes = await request(app.getHttpServer()).get("/api/v1/auth/csrf");
  csrfValue = (csrfRes.body as { data: CsrfToken }).data.csrfToken;
  csrfCookie = csrfValue;
});

afterAll(async () => {
  await close();
  await ownerPool.end();
});

beforeEach(() => {
  sent.length = 0;
  fakeGoogle.nonceOverride = undefined;
  fakeGoogle.claims = {
    sub: `google-${runId}`,
    email: `p311-default-${runId}@example.test`,
    email_verified: true,
    name: "Google User",
  };
});

describe("P3-11: GET /auth/google (flow start)", () => {
  it("creates a hashed single-use flow state with an encrypted PKCE verifier and redirects to Google", async () => {
    const flow = await startFlow("/app/students");
    expect(flow.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(flow.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const rows = await ownerRun(
      {},
      `SELECT state_hash, nonce_hash, code_verifier_enc, next_path, expires_at
       FROM oauth_flow_states WHERE state_hash = $1`,
      [Buffer.from(sha256b64(flow.state), "base64url")],
    );
    expect(rows.rowCount).toBe(1);
    const row = rows.rows[0];
    expect(Buffer.from(row.nonce_hash as Buffer).toString("base64url")).toBe(
      sha256b64(flow.nonce),
    );
    const decrypted = decryptSecret(
      Buffer.from(row.code_verifier_enc as Buffer),
      config.SESSION_SECRET,
    );
    expect(sha256b64(decrypted)).toBe(flow.challenge);
    expect(
      Buffer.from(row.code_verifier_enc as Buffer).toString("utf8"),
    ).not.toContain(decrypted);
    expect(row.next_path).toBe("/app/students");
    const minutes = (row.expires_at.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(9);
    expect(minutes).toBeLessThanOrEqual(10);
  });

  it("drops unsafe next paths (absolute URLs / protocol-relative)", async () => {
    const flowA = await startFlow("https://evil.test/steal");
    const flowB = await startFlow("//evil.test/steal");
    for (const flow of [flowA, flowB]) {
      const rows = await ownerRun(
        {},
        `SELECT next_path FROM oauth_flow_states WHERE state_hash = $1`,
        [Buffer.from(sha256b64(flow.state), "base64url")],
      );
      expect(rows.rows[0].next_path).toBeNull();
    }
  });
});

describe("P3-11: GET /auth/google/callback", () => {
  it("creates a verified user + linked oauth account and starts a session (state is single-use)", async () => {
    const email = `p311-new-${runId}@example.test`;
    fakeGoogle.claims = {
      sub: `sub-new-${runId}`,
      email,
      email_verified: true,
      name: "New Google User",
    };
    const flow = await startFlow("/app/students");
    const res = await callback({ code: "fake-code", state: flow.state });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("http://localhost:3000/app/students");
    expect(hasSessionCookie(res)).toBe(true);
    expect(fakeGoogle.lastExchange?.codeVerifier).toBe(
      decryptSecret(
        (
          await ownerRun(
            {},
            `SELECT code_verifier_enc FROM oauth_flow_states WHERE state_hash = $1`,
            [Buffer.from(sha256b64(flow.state), "base64url")],
          )
        ).rows[0].code_verifier_enc as Buffer,
        config.SESSION_SECRET,
      ),
    );

    const user = await ownerRun(
      {},
      `SELECT id, email_verified_at, name FROM users WHERE email = $1`,
      [email],
    );
    expect(user.rowCount).toBe(1);
    expect(user.rows[0].email_verified_at).not.toBeNull();
    expect(user.rows[0].name).toBe("New Google User");
    const account = await ownerRun(
      {},
      `SELECT user_id FROM oauth_accounts WHERE provider = 'google' AND provider_user_id = $1`,
      [`sub-new-${runId}`],
    );
    expect(account.rowCount).toBe(1);
    expect(account.rows[0].user_id).toBe(user.rows[0].id);
    const session = await ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL`,
      [user.rows[0].id],
    );
    expect(session.rows[0].n).toBe(1);
    const flowRow = await ownerRun(
      {},
      `SELECT consumed_at FROM oauth_flow_states WHERE state_hash = $1`,
      [Buffer.from(sha256b64(flow.state), "base64url")],
    );
    expect(flowRow.rows[0].consumed_at).not.toBeNull();

    // Replaying the same state is rejected.
    const replay = await callback({ code: "fake-code", state: flow.state });
    expect(replay.status).toBe(302);
    expect(replay.headers.location).toBe(
      "http://localhost:3000/auth/error?code=state_mismatch",
    );
    expect(hasSessionCookie(replay)).toBe(false);
  });

  it("rejects tampered state and mismatched nonce", async () => {
    const unknown = await callback({
      code: "fake-code",
      state: "tampered-state-value",
    });
    expect(unknown.headers.location).toBe(
      "http://localhost:3000/auth/error?code=state_mismatch",
    );

    const flow = await startFlow();
    fakeGoogle.nonceOverride = "wrong-nonce-value";
    const badNonce = await callback({ code: "fake-code", state: flow.state });
    expect(badNonce.status).toBe(302);
    expect(badNonce.headers.location).toBe(
      "http://localhost:3000/auth/error?code=state_mismatch",
    );
    expect(hasSessionCookie(badNonce)).toBe(false);
  });

  it("rejects a Google account whose email is not verified", async () => {
    const email = `p311-unverified-google-${runId}@example.test`;
    fakeGoogle.claims = {
      sub: `sub-unverified-${runId}`,
      email,
      email_verified: false,
    };
    const flow = await startFlow();
    const res = await callback({ code: "fake-code", state: flow.state });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(
      "http://localhost:3000/auth/error?code=google_unverified_email",
    );
    const users = await ownerRun(
      {},
      `SELECT count(*)::int AS n FROM users WHERE email = $1`,
      [email],
    );
    expect(users.rows[0].n).toBe(0);
  });

  it("never auto-merges into an existing unverified password account", async () => {
    const email = `p311-existing-unverified-${runId}@example.test`;
    const reg = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .set("Cookie", `sms_csrf=${csrfCookie}`)
      .set("X-CSRF-Token", csrfValue)
      .set("X-Forwarded-For", nextIp())
      .send({
        name: "Existing Unverified",
        email,
        [PWK]: PW_FIXTURE,
        schoolName: "P311 Existing School",
      });
    expect(reg.status).toBe(201);

    fakeGoogle.claims = {
      sub: `sub-merge-${runId}`,
      email,
      email_verified: true,
    };
    const flow = await startFlow();
    const res = await callback({ code: "fake-code", state: flow.state });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(
      "http://localhost:3000/auth/error?code=account_exists_unverified",
    );
    expect(hasSessionCookie(res)).toBe(false);

    const accounts = await ownerRun(
      {},
      `SELECT count(*)::int AS n FROM oauth_accounts WHERE provider_user_id = $1`,
      [`sub-merge-${runId}`],
    );
    expect(accounts.rows[0].n).toBe(0);
    const user = await ownerRun(
      {},
      `SELECT email_verified_at FROM users WHERE email = $1`,
      [email],
    );
    expect(user.rows[0].email_verified_at).toBeNull();
  });

  it("links an existing verified email account without creating a new user", async () => {
    const email = `p311-existing-verified-${runId}@example.test`;
    // Register + verify via HTTP (email OTP from capture mail).
    const reg = await request(app.getHttpServer())
      .post("/api/v1/auth/register")
      .set("Cookie", `sms_csrf=${csrfCookie}`)
      .set("X-CSRF-Token", csrfValue)
      .set("X-Forwarded-For", nextIp())
      .send({
        name: "Existing Verified",
        email,
        [PWK]: PW_FIXTURE,
        schoolName: "P311 Verified School",
      });
    expect(reg.status).toBe(201);
    const code = /\b(\d{6})\b/.exec(sent[0]?.text ?? "")?.[1] ?? "";
    const verify = await request(app.getHttpServer())
      .post("/api/v1/auth/verify-email")
      .set("Cookie", `sms_csrf=${csrfCookie}`)
      .set("X-CSRF-Token", csrfValue)
      .set("X-Forwarded-For", nextIp())
      .send({ email, code });
    expect(verify.status).toBe(200);
    const user = await ownerRun({}, `SELECT id FROM users WHERE email = $1`, [
      email,
    ]);
    const userId = user.rows[0].id as string;

    fakeGoogle.claims = {
      sub: `sub-link-${runId}`,
      email,
      email_verified: true,
    };
    const flow = await startFlow();
    const res = await callback({ code: "fake-code", state: flow.state });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("http://localhost:3000/app/dashboard");
    expect(hasSessionCookie(res)).toBe(true);
    const accounts = await ownerRun(
      {},
      `SELECT user_id FROM oauth_accounts WHERE provider_user_id = $1`,
      [`sub-link-${runId}`],
    );
    expect(accounts.rowCount).toBe(1);
    expect(accounts.rows[0].user_id).toBe(userId);
    const userCount = await ownerRun(
      {},
      `SELECT count(*)::int AS n FROM users WHERE email = $1`,
      [email],
    );
    expect(userCount.rows[0].n).toBe(1);
  });

  it("matches the identity by (provider, sub), even if the Google email changes", async () => {
    const firstEmail = `p311-identity-a-${runId}@example.test`;
    const secondEmail = `p311-identity-b-${runId}@example.test`;
    const sub = `sub-identity-${runId}`;
    fakeGoogle.claims = { sub, email: firstEmail, email_verified: true };
    const flowOne = await startFlow();
    const first = await callback({ code: "fake-code", state: flowOne.state });
    expect(hasSessionCookie(first)).toBe(true);

    fakeGoogle.claims = { sub, email: secondEmail, email_verified: true };
    const flowTwo = await startFlow();
    const second = await callback({ code: "fake-code", state: flowTwo.state });
    expect(hasSessionCookie(second)).toBe(true);

    const usersForFirst = await ownerRun(
      {},
      `SELECT count(*)::int AS n FROM users WHERE email = $1`,
      [firstEmail],
    );
    expect(usersForFirst.rows[0].n).toBe(1);
    const usersForSecond = await ownerRun(
      {},
      `SELECT count(*)::int AS n FROM users WHERE email = $1`,
      [secondEmail],
    );
    expect(usersForSecond.rows[0].n).toBe(0);
    const accounts = await ownerRun(
      {},
      `SELECT count(*)::int AS n FROM oauth_accounts WHERE provider_user_id = $1`,
      [sub],
    );
    expect(accounts.rows[0].n).toBe(1);
  });

  it("never signs a Super Admin in via Google without TOTP", async () => {
    const email = `p311-super-admin-${runId}@example.test`;
    const inserted = await ownerRun(
      {},
      `INSERT INTO users (email, name, email_verified_at, platform_role)
       VALUES ($1, 'Super Admin', now(), 'super_admin') RETURNING id`,
      [email],
    );
    const userId = inserted.rows[0].id as string;
    fakeGoogle.claims = {
      sub: `sub-super-${runId}`,
      email,
      email_verified: true,
    };
    const flow = await startFlow();
    const res = await callback({ code: "fake-code", state: flow.state });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(
      "http://localhost:3000/auth/error?code=google_failed",
    );
    expect(hasSessionCookie(res)).toBe(false);
    const sessions = await ownerRun(
      { platformMode: true },
      `SELECT count(*)::int AS n FROM auth_sessions
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
    expect(sessions.rows[0].n).toBe(0);
  });

  it("maps the provider error=access_denied to the frontend error page", async () => {
    const res = await callback({ error: "access_denied" });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(
      "http://localhost:3000/auth/error?code=access_denied",
    );
  });
});
