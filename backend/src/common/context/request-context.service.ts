import { Inject, Injectable } from "@nestjs/common";
import type { Role } from "@sms/contracts";
import { ClsService } from "nestjs-cls";
import type { TenantCtx } from "../../database/tenant-context.js";
import {
  CTX_EMAIL_VERIFIED,
  CTX_IP,
  CTX_PLATFORM_MODE,
  CTX_PLATFORM_ROLE,
  CTX_REQUEST_ID,
  CTX_ROLE,
  CTX_SESSION_ID,
  CTX_SCHOOL_ID,
  CTX_SUPPORT_MODE,
  CTX_USER_ID,
} from "./context.constants.js";

export interface RequestContextSnapshot {
  readonly requestId: string;
  readonly userId?: string;
  readonly schoolId?: string;
  readonly role?: Role;
  readonly platformMode: boolean;
  readonly supportMode: boolean;
}

export interface RequestUserInput {
  readonly userId: string;
  readonly role?: Role;
}

export interface RequestTenantInput {
  readonly schoolId: string;
  readonly platformMode?: boolean;
}

/**
 * Typed access to the per-request CLS store (P2-06, TRD §3.3 #6).
 * `SessionGuard` (P3-06) sets the user, `TenantGuard` (P5-02) the tenant —
 * always derived from the session, never from request input (S-03).
 */
@Injectable()
export class RequestContextService {
  constructor(@Inject(ClsService) private readonly cls: ClsService) {}

  get requestId(): string {
    return this.cls.get<string>(CTX_REQUEST_ID) ?? "";
  }

  get userId(): string | undefined {
    return this.cls.get<string>(CTX_USER_ID);
  }

  get schoolId(): string | undefined {
    return this.cls.get<string>(CTX_SCHOOL_ID);
  }

  get role(): Role | undefined {
    return this.cls.get<Role>(CTX_ROLE);
  }

  get platformMode(): boolean {
    return this.cls.get<boolean>(CTX_PLATFORM_MODE) === true;
  }

  get ip(): string | undefined {
    return this.cls.get<string>(CTX_IP);
  }

  get sessionId(): string | undefined {
    return this.cls.get<string>(CTX_SESSION_ID);
  }

  get emailVerified(): boolean {
    return this.cls.get<boolean>(CTX_EMAIL_VERIFIED) === true;
  }

  get platformRole(): "none" | "super_admin" | undefined {
    return this.cls.get<"none" | "super_admin">(CTX_PLATFORM_ROLE);
  }

  /**
   * Super Admin support mode (P14-01): the session is viewing one school's
   * workspace read-only. Set by `TenantGuard` from the session, never from
   * request input.
   */
  get supportMode(): boolean {
    return this.cls.get<boolean>(CTX_SUPPORT_MODE) === true;
  }

  setSupportMode(active: boolean): void {
    this.cls.set(CTX_SUPPORT_MODE, active);
  }

  setSession(input: {
    readonly sessionId: string;
    readonly emailVerified: boolean;
    readonly platformRole: "none" | "super_admin";
  }): void {
    this.cls.set(CTX_SESSION_ID, input.sessionId);
    this.cls.set(CTX_EMAIL_VERIFIED, input.emailVerified);
    this.cls.set(CTX_PLATFORM_ROLE, input.platformRole);
  }

  setUser(input: RequestUserInput): void {
    this.cls.set(CTX_USER_ID, input.userId);
    this.cls.set(CTX_ROLE, input.role);
  }

  setTenant(input: RequestTenantInput): void {
    this.cls.set(CTX_SCHOOL_ID, input.schoolId);
    this.cls.set(CTX_PLATFORM_MODE, input.platformMode === true);
  }

  snapshot(): RequestContextSnapshot {
    return {
      requestId: this.requestId,
      userId: this.userId,
      schoolId: this.schoolId,
      role: this.role,
      platformMode: this.platformMode,
      supportMode: this.supportMode,
    };
  }

  /** Tenant context for `PrismaService.forTenant()/tenantTransaction()`. */
  toTenantCtx(): TenantCtx {
    return {
      schoolId: this.schoolId,
      userId: this.userId,
      platformMode: this.platformMode,
    };
  }
}
