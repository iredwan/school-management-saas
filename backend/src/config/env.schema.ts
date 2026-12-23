import { isAbsolute } from "node:path";
import { z } from "zod";

/**
 * Backend environment contract (TRD §8, P2-01). Names are normative; every
 * value is validated by this Zod schema at boot. Missing/invalid configuration
 * throws `EnvValidationError` (clear message, no values echoed) so the process
 * can exit before serving a single request.
 */

const booleanEnv = (defaultValue: boolean) =>
  z.preprocess((value) => {
    if (value === undefined || value === "") return defaultValue;
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
      const normalized = value.trim().toLowerCase();
      if (["true", "1", "yes", "on"].includes(normalized)) return true;
      if (["false", "0", "no", "off"].includes(normalized)) return false;
    }
    return value;
  }, z.boolean());

const intEnv = (defaultValue: number, min: number, max: number) =>
  z.preprocess((value) => {
    if (value === undefined || value === "") return defaultValue;
    if (typeof value === "string") return Number(value);
    return value;
  }, z.number().int().min(min).max(max));

const emptyToUndefined = (value: unknown): unknown =>
  value === "" ? undefined : value;

const optionalString = z.preprocess(emptyToUndefined, z.string().optional());

const optionalUrl = z.preprocess(emptyToUndefined, z.url().optional());

const requiredString = (hint: string) =>
  z.string({ error: `is required (${hint})` });

const secretEnv = requiredString(
  "at least 32 characters, from a secret store",
).min(32, "must be at least 32 characters");

const corsOriginsEnv = z.preprocess(
  (value) => {
    if (value === undefined || value === "") return ["http://localhost:3000"];
    if (typeof value === "string") {
      return value
        .split(",")
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0);
    }
    return value;
  },
  z.array(z.url()).min(1, "must contain at least one origin URL"),
);

const databaseUrlEnv = requiredString(
  "postgresql:// connection string for the runtime role",
).refine(
  (value) => /^postgres(ql)?:\/\//.test(value),
  "must be a postgresql:// connection string",
);

const absolutePathEnv = requiredString(
  "absolute path outside any web root",
).refine(isAbsolute, "must be an absolute path");

export const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: intEnv(4000, 1, 65535),

  DATABASE_URL: databaseUrlEnv,
  MIGRATION_DATABASE_URL: z.preprocess(
    emptyToUndefined,
    databaseUrlEnv.optional(),
  ),

  FRONTEND_URL: z.url().default("http://localhost:3000"),
  API_BASE_URL: z.url().default("http://localhost:4000"),
  CORS_ALLOWED_ORIGINS: corsOriginsEnv,
  TRUST_PROXY: intEnv(0, 0, 20),

  SESSION_SECRET: secretEnv,
  SESSION_ABSOLUTE_TTL_HOURS: intEnv(12, 1, 720),
  SESSION_IDLE_TTL_MINUTES: intEnv(60, 1, 1440),
  COOKIE_DOMAIN: optionalString,
  COOKIE_SAME_SITE: z.enum(["lax", "strict", "none"]).default("lax"),

  GOOGLE_CLIENT_ID: optionalString,
  GOOGLE_CLIENT_SECRET: optionalString,
  GOOGLE_REDIRECT_URI: optionalUrl,

  SMTP_HOST: z.string().default("localhost"),
  SMTP_PORT: intEnv(1025, 1, 65535),
  SMTP_SECURE: booleanEnv(false),
  SMTP_USER: optionalString,
  SMTP_PASSWORD: optionalString,
  SMTP_FROM_EMAIL: z.email().default("no-reply@sms.local"),
  SMTP_FROM_NAME: z.string().default("School Management"),

  OTP_TTL_MINUTES: intEnv(10, 1, 60),
  OTP_MAX_ATTEMPTS: intEnv(5, 1, 20),
  OTP_RESEND_COOLDOWN_SECONDS: intEnv(60, 1, 3600),
  OTP_HMAC_SECRET: secretEnv,
  PASSWORD_RESET_TTL_MINUTES: intEnv(30, 1, 120),

  STORAGE_DRIVER: z.enum(["local"]).default("local"),
  STORAGE_LOCAL_DIR: absolutePathEnv,
  UPLOAD_MAX_BYTES: intEnv(5 * 1024 * 1024, 1024, 100 * 1024 * 1024),
  UPLOAD_MAX_PIXELS: intEnv(25_000_000, 10_000, 268_000_000),

  CURSOR_HMAC_SECRET: secretEnv,
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
});

/** DI token for the validated, typed environment configuration. */
export const APP_CONFIG = Symbol("APP_CONFIG");

export type AppConfig = z.infer<typeof envSchema>;

export interface EnvIssue {
  readonly key: string;
  readonly message: string;
}

export class EnvValidationError extends Error {
  readonly issues: readonly EnvIssue[];

  constructor(issues: readonly EnvIssue[]) {
    super(formatEnvIssues(issues));
    this.name = "EnvValidationError";
    this.issues = issues;
  }
}

export function formatEnvIssues(issues: readonly EnvIssue[]): string {
  const lines = issues.map((issue) => `  - ${issue.key}: ${issue.message}`);
  return `Invalid environment configuration:\n${lines.join("\n")}`;
}

/**
 * Validates a raw environment. Never echoes values in the error message —
 * only variable names and the validation reason (TRD S-16).
 */
export function parseEnv(raw: NodeJS.ProcessEnv): AppConfig {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const issues: EnvIssue[] = result.error.issues.map((issue) => ({
      key: issue.path.join(".") || "(root)",
      message: issue.message,
    }));
    throw new EnvValidationError(issues);
  }
  return result.data;
}
