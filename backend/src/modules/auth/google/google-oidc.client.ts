import { Inject, Injectable } from "@nestjs/common";
import {
  authorizationCodeGrant,
  buildAuthorizationUrl,
  discovery,
  type Configuration,
} from "openid-client";
import { APP_CONFIG, type AppConfig } from "../../../config/env.schema.js";
import { AppError } from "../../../common/errors/app-error.js";

/** DI token for the Google OIDC client (overridden in tests). */
export const GOOGLE_OIDC = Symbol("GOOGLE_OIDC");

export const GOOGLE_DISCOVERY_URL =
  "https://accounts.google.com/.well-known/openid-configuration";
export const GOOGLE_SCOPES = "openid email profile";

export interface GoogleAuthorizationRequest {
  readonly state: string;
  readonly nonce: string;
  readonly codeChallenge: string;
  readonly redirectUri: string;
}

export interface GoogleExchangeRequest {
  readonly code: string;
  readonly state: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
}

export interface GoogleClaims {
  readonly sub: string;
  readonly email: string;
  readonly email_verified: boolean;
  readonly name?: string;
  /** Raw nonce claim — hashed and compared against the stored nonce hash. */
  readonly nonce?: string;
}

export interface GoogleOidcClient {
  buildAuthorizationUrl(input: GoogleAuthorizationRequest): Promise<string>;
  exchangeCode(input: GoogleExchangeRequest): Promise<GoogleClaims>;
}

/**
 * Real Google OIDC client (openid-client v6): discovery + authorization-code
 * flow with PKCE (S256) and state; the ID token signature/iss/aud/exp are
 * verified by openid-client, the nonce claim is verified by AuthService
 * against the stored `nonce_hash`.
 */
@Injectable()
export class HttpGoogleOidcClient implements GoogleOidcClient {
  private configuration?: Promise<Configuration>;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private getConfiguration(): Promise<Configuration> {
    if (
      this.config.GOOGLE_CLIENT_ID === undefined ||
      this.config.GOOGLE_CLIENT_SECRET === undefined
    ) {
      throw new AppError("INTERNAL_ERROR", "Google sign-in is not configured.");
    }
    this.configuration ??= discovery(
      new URL(GOOGLE_DISCOVERY_URL),
      this.config.GOOGLE_CLIENT_ID,
      this.config.GOOGLE_CLIENT_SECRET,
    );
    return this.configuration;
  }

  async buildAuthorizationUrl(
    input: GoogleAuthorizationRequest,
  ): Promise<string> {
    const configuration = await this.getConfiguration();
    return buildAuthorizationUrl(configuration, {
      redirect_uri: input.redirectUri,
      response_type: "code",
      scope: GOOGLE_SCOPES,
      state: input.state,
      nonce: input.nonce,
      code_challenge: input.codeChallenge,
      code_challenge_method: "S256",
    }).toString();
  }

  async exchangeCode(input: GoogleExchangeRequest): Promise<GoogleClaims> {
    const configuration = await this.getConfiguration();
    const callbackUrl = new URL(input.redirectUri);
    callbackUrl.searchParams.set("code", input.code);
    callbackUrl.searchParams.set("state", input.state);
    const tokens = await authorizationCodeGrant(configuration, callbackUrl, {
      pkceCodeVerifier: input.codeVerifier,
      expectedState: input.state,
    });
    const claims = tokens.claims();
    if (claims === undefined) {
      throw new AppError(
        "UNAUTHENTICATED",
        "Google did not return an ID token.",
      );
    }
    const nonceClaim = claims.nonce;
    return {
      sub: String(claims.sub),
      email: String(claims.email ?? "").toLowerCase(),
      email_verified: claims.email_verified === true,
      ...(typeof claims.name === "string" ? { name: claims.name } : {}),
      ...(typeof nonceClaim === "string" ? { nonce: nonceClaim } : {}),
    };
  }
}
