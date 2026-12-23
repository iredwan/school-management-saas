import type { AuditService } from "../common/audit/audit.service.js";
import { uuidv7 } from "../common/util/uuid.js";
import type { PrismaService } from "../database/prisma.service.js";
import type { PasswordService } from "../modules/auth/password/password.service.js";
import type { TotpService } from "../modules/auth/totp/totp.service.js";

export interface AdminCreateInput {
  readonly email: string;
  readonly name: string;
  readonly passwordValue: string;
}

export interface AdminCreateResult {
  readonly userId: string;
  readonly email: string;
  readonly otpAuthUri: string;
  readonly recoveryCodes: string[];
}

export interface AdminCreateDeps {
  readonly db: PrismaService;
  readonly passwords: PasswordService;
  readonly totp: TotpService;
  readonly audit: AuditService;
}

/**
 * Creates the Platform Super Admin (P3-14, D-4): verified user with
 * `platform_role = super_admin`, an Argon2id password credential, an
 * unconfirmed TOTP credential (confirmed on the first successful code) and
 * 10 single-use hashed recovery codes. Refuses to overwrite an existing
 * email; writes a `platform.admin_create` audit row.
 *
 * Only reachable through the `admin:create` CLI — no HTTP route accepts a
 * platform role (register is a strict schema that rejects it).
 */
export async function createSuperAdmin(
  deps: AdminCreateDeps,
  input: AdminCreateInput,
): Promise<AdminCreateResult> {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (name.length === 0 || name.length > 120) {
    throw new Error("Admin name must be 1-120 characters.");
  }
  const existing = await deps.db.user.findUnique({ where: { email } });
  if (existing !== null) {
    throw new Error(`A user with email ${email} already exists.`);
  }
  deps.passwords.assertPolicy(input.passwordValue, { email });
  const passwordHash = await deps.passwords.hash(input.passwordValue);
  const enrollment = deps.totp.generateEnrollment(email);
  const recoveryCodes = deps.totp.generateRecoveryCodes();
  const userId = uuidv7();

  await deps.db.$transaction(async (tx) => {
    await tx.user.create({
      data: {
        id: userId,
        email,
        name,
        emailVerifiedAt: new Date(),
        platformRole: "super_admin",
        locale: "en",
      },
    });
    await tx.passwordCredential.create({
      data: { userId, passwordHash },
    });
    await tx.userTotpCredential.create({
      data: {
        userId,
        secretEnc: new Uint8Array(
          deps.totp.encryptSecretValue(enrollment.secretValue),
        ),
        confirmedAt: null,
      },
    });
    await tx.userRecoveryCode.createMany({
      data: recoveryCodes.map((code) => ({
        userId,
        codeHash: new Uint8Array(deps.totp.hashRecoveryCode(code)),
      })),
    });
  });

  await deps.audit.record({
    action: "platform.admin_create",
    actorUserId: userId,
    actorRole: "super_admin",
    targetType: "user",
    targetId: userId,
  });

  return {
    userId,
    email,
    otpAuthUri: enrollment.otpAuthUri,
    recoveryCodes,
  };
}
