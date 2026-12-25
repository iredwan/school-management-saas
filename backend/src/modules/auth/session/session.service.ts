import { Inject, Injectable } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import type { AuthSession, User } from "../../../generated/prisma/client.js";
import type { SessionInfo } from "@sms/contracts";
import { APP_CONFIG, type AppConfig } from "../../../config/env.schema.js";
import { AuthRepository } from "../auth.repository.js";

export const SESSION_TOKEN_BYTES = 32;
export const SESSION_SLIDE_INTERVAL_MS = 60_000;
export const REMEMBER_ME_TTL_HOURS = 14 * 24;
export const USER_AGENT_MAX_LENGTH = 200;

/** 32 random bytes, base64url (43 chars) — only this raw token goes in the cookie. */
export function generateSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString("base64url");
}

export function hashSessionToken(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

export function hashCsrfSecret(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

export function truncateUserAgent(
  userAgent: string | null | undefined,
): string | null {
  if (typeof userAgent !== "string" || userAgent.length === 0) return null;
  return userAgent.slice(0, USER_AGENT_MAX_LENGTH);
}

export interface CreateSessionInput {
  readonly userId: string;
  readonly activeSchoolId?: string | null;
  readonly ip?: string | null;
  readonly userAgent?: string | null;
  /** Raw CSRF token sent with the login/verify request (stored hashed). */
  readonly csrfToken: string;
  readonly rememberMe?: boolean;
}

export interface CreatedSession {
  readonly session: AuthSession;
  readonly token: string;
  /** Cookie max-age hint in ms (only used when rememberMe is on). */
  readonly maxAgeMs: number;
}

export interface ValidatedSession {
  readonly session: AuthSession;
  readonly user: User;
}

/**
 * Server-side session service (P3-05, TRD §3.6, 05_Schema §3.1):
 *  - raw token in the cookie, only sha256(token) in `auth_sessions`;
 *  - idle (default 60 min, slid at most once per minute) and absolute
 *    (default 12 h, remember-me up to 14 days) expiry;
 *  - rotate = revoke old + create new; revoke one / all / all-others;
 *  - `reauth_at` step-up marker; CSRF secret stored hashed.
 */
@Injectable()
export class SessionService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuthRepository) private readonly repo: AuthRepository,
  ) {}

  private get idleTtlMs(): number {
    return this.config.SESSION_IDLE_TTL_MINUTES * 60_000;
  }

  private get absoluteTtlMs(): number {
    return this.config.SESSION_ABSOLUTE_TTL_HOURS * 60 * 60_000;
  }

  async create(input: CreateSessionInput): Promise<CreatedSession> {
    const now = new Date();
    const rememberMe = input.rememberMe === true;
    const absoluteTtlMs = rememberMe
      ? REMEMBER_ME_TTL_HOURS * 60 * 60_000
      : this.absoluteTtlMs;
    const absoluteExpiresAt = new Date(now.getTime() + absoluteTtlMs);
    const idleExpiresAt = new Date(
      Math.min(now.getTime() + this.idleTtlMs, absoluteExpiresAt.getTime()),
    );
    const token = generateSessionToken();
    const session = await this.repo.createSession({
      userId: input.userId,
      tokenHash: hashSessionToken(token),
      csrfSecretHash: hashCsrfSecret(input.csrfToken),
      activeSchoolId: input.activeSchoolId ?? null,
      ip: input.ip ?? null,
      userAgent: truncateUserAgent(input.userAgent),
      lastSeenAt: now,
      idleExpiresAt,
      absoluteExpiresAt,
    });
    return { session, token, maxAgeMs: absoluteTtlMs };
  }

  /**
   * Validates a raw session token. Returns null for unknown/revoked/expired
   * sessions or non-active users. Slides the idle window (write throttled to
   * one update per minute).
   */
  async validate(token: string): Promise<ValidatedSession | null> {
    const now = new Date();
    const session = await this.repo.findSessionByTokenHash(
      hashSessionToken(token),
    );
    if (session === null) return null;
    if (session.revokedAt !== null) return null;
    if (session.absoluteExpiresAt.getTime() <= now.getTime()) return null;
    if (session.idleExpiresAt.getTime() <= now.getTime()) return null;
    if (session.user.status !== "active") return null;

    let current = session;
    if (
      now.getTime() - session.lastSeenAt.getTime() >
      SESSION_SLIDE_INTERVAL_MS
    ) {
      const idleExpiresAt = new Date(
        Math.min(
          now.getTime() + this.idleTtlMs,
          session.absoluteExpiresAt.getTime(),
        ),
      );
      current = {
        ...session,
        ...(await this.repo.updateSession(session.id, {
          lastSeenAt: now,
          idleExpiresAt,
        })),
      };
    }
    const { user, ...sessionRow } = current;
    return { session: sessionRow, user };
  }

  /** Revokes one session (idempotent for already-revoked rows). */
  async revokeSession(sessionId: string, reason: string): Promise<number> {
    return this.repo.revokeSessionsWhere({ id: sessionId }, reason, new Date());
  }

  /** Revokes every active session of a user (optionally keeping one). */
  async revokeAllForUser(
    userId: string,
    reason: string,
    exceptSessionId?: string,
  ): Promise<number> {
    return this.repo.revokeSessionsWhere(
      {
        userId,
        ...(exceptSessionId === undefined
          ? {}
          : { id: { not: exceptSessionId } }),
      },
      reason,
      new Date(),
    );
  }

  /** Marks a recent password re-authentication (step-up auth marker). */
  async markReauthenticated(sessionId: string, at: Date = new Date()) {
    return this.repo.updateSession(sessionId, { reauthAt: at });
  }

  /** Switches the active school of a session (P5-02, `POST /auth/active-school`). */
  async setActiveSchool(
    sessionId: string,
    activeSchoolId: string,
  ): Promise<AuthSession> {
    return this.repo.updateSession(sessionId, { activeSchoolId });
  }

  /**
   * Enters/leaves Super Admin support mode on one session (P14-01): the
   * school viewed read-only, or null to leave. Server-side only — the value
   * is written by the platform service, never read from request input.
   */
  async setSupportSchool(
    sessionId: string,
    supportSchoolId: string | null,
  ): Promise<AuthSession> {
    return this.repo.updateSession(sessionId, { supportSchoolId });
  }

  findSessionById(sessionId: string): Promise<AuthSession | null> {
    return this.repo.findSessionById(sessionId);
  }

  listActiveSessions(userId: string): Promise<AuthSession[]> {
    return this.repo.listActiveSessions(userId, new Date());
  }

  async findSessionForUser(
    sessionId: string,
    userId: string,
  ): Promise<AuthSession | null> {
    const session = await this.repo.findSessionById(sessionId);
    if (session === null || session.userId !== userId) return null;
    return session;
  }

  toSessionInfo(
    session: AuthSession,
    currentSessionId: string | null,
  ): SessionInfo {
    return {
      id: session.id,
      createdAt: session.createdAt.toISOString(),
      lastSeenAt: session.lastSeenAt.toISOString(),
      ip: session.ip ?? null,
      userAgent: session.userAgent ?? null,
      current: session.id === currentSessionId,
    };
  }
}
