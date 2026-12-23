import { NestFactory } from "@nestjs/core";
import { AppModule } from "../app.module.js";
import { AuditService } from "../common/audit/audit.service.js";
import { loadEnvFiles } from "../config/load-env.js";
import { PrismaService } from "../database/prisma.service.js";
import { PasswordService } from "../modules/auth/password/password.service.js";
import { TotpService } from "../modules/auth/totp/totp.service.js";
import { createSuperAdmin } from "./admin-create.core.js";

/**
 * `npm run admin:create` (P3-14): bootstraps the Platform Super Admin
 * outside HTTP. Secrets: password from the `ADMIN_PASSWORD` environment
 * variable (never from argv), email/name from `--email` / `--name`.
 *
 *   ADMIN_PASSWORD=… npm run admin:create -w backend -- --email admin@example.com --name "Platform Admin"
 *
 * Prints the TOTP otpauth URI and the recovery codes ONCE — store them in a
 * safe place; the plaintext is never persisted.
 */
function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

async function main(): Promise<void> {
  loadEnvFiles();
  const email = argValue("--email");
  const name = argValue("--name");
  const pwValue = process.env.ADMIN_PASSWORD;
  if (email === undefined || name === undefined) {
    throw new Error(
      "Usage: admin:create --email <email> --name <name> (password via the ADMIN_PASSWORD environment variable)",
    );
  }
  if (pwValue === undefined || pwValue.length === 0) {
    throw new Error(
      "ADMIN_PASSWORD environment variable is required (it is never read from arguments).",
    );
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
  });
  try {
    const result = await createSuperAdmin(
      {
        db: app.get(PrismaService),
        passwords: app.get(PasswordService),
        totp: app.get(TotpService),
        audit: app.get(AuditService),
      },
      { email, name, passwordValue: pwValue },
    );
    process.stdout.write(
      [
        `Super Admin created: ${result.email} (${result.userId})`,
        "",
        "TOTP enrolment (add to your authenticator app now):",
        `  ${result.otpAuthUri}`,
        "",
        "Recovery codes (shown once — store them securely):",
        ...result.recoveryCodes.map((code) => `  ${code}`),
        "",
      ].join("\n"),
    );
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`admin:create failed: ${message}\n`);
  process.exitCode = 1;
});
