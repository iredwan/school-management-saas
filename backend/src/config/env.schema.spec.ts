import { describe, expect, it } from "vitest";
import { EnvValidationError, parseEnv } from "./env.schema.js";

// P2-01: the TRD §8 environment schema. Pure validation — no process.env
// access, no files, no database.

const baseEnv = {
  DATABASE_URL: "postgresql://sms_app:dev-pass@localhost:5432/sms_dev",
  SESSION_SECRET: "s".repeat(32),
  OTP_HMAC_SECRET: "o".repeat(32),
  CURSOR_HMAC_SECRET: "c".repeat(32),
  STORAGE_LOCAL_DIR: "/var/lib/sms/storage-private",
};

function expectEnvError(env: Record<string, unknown>): EnvValidationError {
  try {
    parseEnv(env as NodeJS.ProcessEnv);
  } catch (error) {
    expect(error).toBeInstanceOf(EnvValidationError);
    return error as EnvValidationError;
  }
  throw new Error("expected parseEnv to throw");
}

describe("P2-01: parseEnv (TRD §8 schema)", () => {
  it("accepts the minimal valid environment and applies documented defaults", () => {
    const config = parseEnv(baseEnv as NodeJS.ProcessEnv);
    expect(config.NODE_ENV).toBe("development");
    expect(config.PORT).toBe(4000);
    expect(config.FRONTEND_URL).toBe("http://localhost:3000");
    expect(config.API_BASE_URL).toBe("http://localhost:4000");
    expect(config.CORS_ALLOWED_ORIGINS).toEqual(["http://localhost:3000"]);
    expect(config.TRUST_PROXY).toBe(0);
    expect(config.SESSION_ABSOLUTE_TTL_HOURS).toBe(12);
    expect(config.SESSION_IDLE_TTL_MINUTES).toBe(60);
    expect(config.COOKIE_SAME_SITE).toBe("lax");
    expect(config.SMTP_HOST).toBe("localhost");
    expect(config.SMTP_PORT).toBe(1025);
    expect(config.SMTP_SECURE).toBe(false);
    expect(config.SMTP_FROM_EMAIL).toBe("no-reply@sms.local");
    expect(config.OTP_TTL_MINUTES).toBe(10);
    expect(config.OTP_MAX_ATTEMPTS).toBe(5);
    expect(config.OTP_RESEND_COOLDOWN_SECONDS).toBe(60);
    expect(config.PASSWORD_RESET_TTL_MINUTES).toBe(30);
    expect(config.STORAGE_DRIVER).toBe("local");
    expect(config.UPLOAD_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(config.UPLOAD_MAX_PIXELS).toBe(25_000_000);
    expect(config.LOG_LEVEL).toBe("info");
    expect(config.COOKIE_DOMAIN).toBeUndefined();
    expect(config.GOOGLE_CLIENT_ID).toBeUndefined();
  });

  it("coerces string environment values (numbers, booleans, comma lists, empty optionals)", () => {
    const config = parseEnv({
      ...baseEnv,
      NODE_ENV: "production",
      PORT: "8080",
      TRUST_PROXY: "2",
      CORS_ALLOWED_ORIGINS:
        "https://app.example.com, https://admin.example.com",
      SMTP_SECURE: "true",
      COOKIE_DOMAIN: "",
      GOOGLE_CLIENT_ID: "",
      MIGRATION_DATABASE_URL: "",
      LOG_LEVEL: "debug",
      UPLOAD_MAX_BYTES: "1048576",
    } as NodeJS.ProcessEnv);
    expect(config.NODE_ENV).toBe("production");
    expect(config.PORT).toBe(8080);
    expect(config.TRUST_PROXY).toBe(2);
    expect(config.CORS_ALLOWED_ORIGINS).toEqual([
      "https://app.example.com",
      "https://admin.example.com",
    ]);
    expect(config.SMTP_SECURE).toBe(true);
    expect(config.COOKIE_DOMAIN).toBeUndefined();
    expect(config.GOOGLE_CLIENT_ID).toBeUndefined();
    expect(config.MIGRATION_DATABASE_URL).toBeUndefined();
    expect(config.LOG_LEVEL).toBe("debug");
    expect(config.UPLOAD_MAX_BYTES).toBe(1048576);
  });

  it("lists every missing required variable by name (never values)", () => {
    const error = expectEnvError({});
    const keys = error.issues.map((issue) => issue.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        "DATABASE_URL",
        "SESSION_SECRET",
        "OTP_HMAC_SECRET",
        "CURSOR_HMAC_SECRET",
        "STORAGE_LOCAL_DIR",
      ]),
    );
    expect(error.message).toContain("Invalid environment configuration:");
    expect(error.message).toContain("DATABASE_URL");
  });

  it("never echoes secret values in the error message", () => {
    const validOtpSecret = "super-secret-otp-key-value-1234567890";
    const error = expectEnvError({
      ...baseEnv,
      OTP_HMAC_SECRET: validOtpSecret,
      SESSION_SECRET: "too-short",
    });
    expect(error.message).toContain("SESSION_SECRET");
    expect(error.message).not.toContain(validOtpSecret);
    expect(error.message).not.toContain("too-short");
  });

  it("rejects short (or empty) secrets", () => {
    const error = expectEnvError({
      ...baseEnv,
      SESSION_SECRET: "short",
      OTP_HMAC_SECRET: "",
      CURSOR_HMAC_SECRET: "c".repeat(31),
    });
    const keys = error.issues.map((issue) => issue.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        "SESSION_SECRET",
        "OTP_HMAC_SECRET",
        "CURSOR_HMAC_SECRET",
      ]),
    );
  });

  it("rejects a non-postgres DATABASE_URL and a relative storage directory", () => {
    const error = expectEnvError({
      ...baseEnv,
      DATABASE_URL: "mysql://user:pw@localhost:3306/db",
      STORAGE_LOCAL_DIR: "relative/storage",
    });
    const keys = error.issues.map((issue) => issue.key);
    expect(keys).toContain("DATABASE_URL");
    expect(keys).toContain("STORAGE_LOCAL_DIR");
  });

  it("rejects invalid enum/URL/integer values", () => {
    const error = expectEnvError({
      ...baseEnv,
      LOG_LEVEL: "verbose",
      CORS_ALLOWED_ORIGINS: "not-a-url",
      PORT: "0",
      SMTP_FROM_EMAIL: "not-an-email",
      COOKIE_SAME_SITE: "none-allowed",
    });
    const keys = error.issues.map((issue) => issue.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        "LOG_LEVEL",
        "PORT",
        "SMTP_FROM_EMAIL",
        "COOKIE_SAME_SITE",
      ]),
    );
    expect(keys.some((key) => key.startsWith("CORS_ALLOWED_ORIGINS"))).toBe(
      true,
    );
  });

  it("accepts a production configuration with full URLs and boolean/num strings", () => {
    const config = parseEnv({
      ...baseEnv,
      NODE_ENV: "production",
      FRONTEND_URL: "https://app.example.com",
      API_BASE_URL: "https://api.example.com",
      CORS_ALLOWED_ORIGINS: "https://app.example.com",
      TRUST_PROXY: "1",
      SESSION_SECRET: "a".repeat(48),
      OTP_HMAC_SECRET: "b".repeat(48),
      CURSOR_HMAC_SECRET: "c".repeat(48),
      COOKIE_SAME_SITE: "strict",
      GOOGLE_CLIENT_ID: "client-id.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "google-secret-value",
      GOOGLE_REDIRECT_URI:
        "https://api.example.com/api/v1/auth/google/callback",
      SMTP_HOST: "smtp.example.com",
      SMTP_PORT: "587",
      SMTP_SECURE: "0",
      SMTP_USER: "mailer",
      SMTP_PASSWORD: "smtp-pass",
      SMTP_FROM_EMAIL: "no-reply@example.com",
      SMTP_FROM_NAME: "Example School",
      STORAGE_LOCAL_DIR: "/var/lib/sms/storage-private",
      UPLOAD_MAX_BYTES: "10485760",
      UPLOAD_MAX_PIXELS: "40000000",
      LOG_LEVEL: "warn",
    } as NodeJS.ProcessEnv);
    expect(config.NODE_ENV).toBe("production");
    expect(config.SMTP_PORT).toBe(587);
    expect(config.SMTP_SECURE).toBe(false);
    expect(config.COOKIE_SAME_SITE).toBe("strict");
    expect(config.GOOGLE_REDIRECT_URI).toBe(
      "https://api.example.com/api/v1/auth/google/callback",
    );
  });
});
