import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError } from "../../../common/errors/app-error.js";
import {
  PrismaService,
  buildPrismaClientOptions,
} from "../../../database/prisma.service.js";
import { testConfig } from "../../../config/test-config.js";
import { AuthRepository } from "../auth.repository.js";
import { hmacOtpCode, OtpService } from "./otp.service.js";

// P3-04 integration: OTP issue/verify lifecycle against real PostgreSQL
// (global table, runtime role sms_app). Needs SMS_APP_DATABASE_URL.

const here = import.meta.dirname ?? new URL(".", import.meta.url).pathname;
const envPath = `${here}/../../../../../.env`;
if (existsSync(envPath)) process.loadEnvFile(envPath);

const appUrl = process.env.SMS_APP_DATABASE_URL;
if (!appUrl) {
  throw new Error(
    "SMS_APP_DATABASE_URL must be set for the OTP integration tests",
  );
}

const config = testConfig();
const runId = randomUUID().slice(0, 8);

let service: PrismaService;
let repo: AuthRepository;
let otp: OtpService;
let userId = "";

async function expectOtpError(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("expected AppError");
}

function wrongCode(code: string): string {
  return code === "000000" ? "111111" : "000000";
}

beforeAll(async () => {
  service = new PrismaService(
    buildPrismaClientOptions({ DATABASE_URL: appUrl }),
  );
  repo = new AuthRepository(service);
  otp = new OtpService(config, repo);
  const user = await service.user.create({
    data: { email: `p304-${runId}@example.test`, name: "P304 User" },
  });
  userId = user.id;
});

afterAll(async () => {
  await service.$disconnect();
});

describe("P3-04: OtpService (msg/global table)", () => {
  it("stores only the HMAC of the code with TTL, attempts and active state", async () => {
    const issued = await otp.issue(userId);
    expect(issued.code).toMatch(/^\d{6}$/);
    const row = await repo.findActiveOtp(userId);
    expect(row).not.toBeNull();
    expect(row?.attempts).toBe(0);
    expect(row?.maxAttempts).toBe(config.OTP_MAX_ATTEMPTS);
    const stored = Buffer.from(row?.codeHmac ?? new Uint8Array());
    expect(
      stored.equals(hmacOtpCode(config.OTP_HMAC_SECRET, userId, issued.code)),
    ).toBe(true);
    // never stores the plaintext code
    expect(stored.toString("utf8")).not.toContain(issued.code);
    const ttlMs = (row?.expiresAt.getTime() ?? 0) - Date.now();
    expect(ttlMs).toBeGreaterThan((config.OTP_TTL_MINUTES - 1) * 60_000);
    expect(ttlMs).toBeLessThanOrEqual(config.OTP_TTL_MINUTES * 60_000);
  });

  it("keeps a single active OTP: reissue invalidates the previous one", async () => {
    const first = await otp.issue(userId);
    const second = await otp.issue(userId);
    const activeCount = await service.emailVerificationOtp.count({
      where: { userId, consumedAt: null, invalidatedAt: null },
    });
    expect(activeCount).toBe(1);
    if (first.code !== second.code) {
      const error = await expectOtpError(otp.verify(userId, first.code));
      expect(error.code).toBe("OTP_INVALID");
    }
  });

  it("increments attempts atomically on wrong codes and reports attempts left", async () => {
    const issued = await otp.issue(userId);
    const error = await expectOtpError(
      otp.verify(userId, wrongCode(issued.code)),
    );
    expect(error.code).toBe("OTP_INVALID");
    expect(error.message).toContain("4 attempts left");
    const row = await repo.findActiveOtp(userId);
    expect(row?.attempts).toBe(1);
  });

  it("consumes a correct code once (single-use)", async () => {
    const issued = await otp.issue(userId);
    await otp.verify(userId, issued.code);
    expect(await repo.findActiveOtp(userId)).toBeNull();
    const consumed = await service.emailVerificationOtp.findFirst({
      where: { userId, consumedAt: { not: null } },
      orderBy: { createdAt: "desc" },
    });
    expect(consumed?.consumedAt).toBeInstanceOf(Date);

    const second = await expectOtpError(otp.verify(userId, issued.code));
    expect(second.code).toBe("OTP_EXPIRED");
  });

  it("rejects an expired OTP and invalidates it", async () => {
    const issued = await otp.issue(userId);
    const active = await repo.findActiveOtp(userId);
    await service.emailVerificationOtp.update({
      where: { id: active?.id ?? "" },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const error = await expectOtpError(otp.verify(userId, issued.code));
    expect(error.code).toBe("OTP_EXPIRED");
    const row = await service.emailVerificationOtp.findUnique({
      where: { id: active?.id ?? "" },
    });
    expect(row?.invalidatedAt).not.toBeNull();
  });

  it("locks after max attempts — even a correct code is refused until a new OTP is issued", async () => {
    const issued = await otp.issue(userId);
    const bad = wrongCode(issued.code);
    for (let attempt = 1; attempt <= config.OTP_MAX_ATTEMPTS; attempt += 1) {
      const error = await expectOtpError(otp.verify(userId, bad));
      expect(error.code).toBe("OTP_INVALID");
    }
    const locked = await expectOtpError(otp.verify(userId, issued.code));
    expect(locked.code).toBe("OTP_INVALID");
    expect(locked.message).toContain("Too many attempts");

    // Resend (new OTP) resets the attempt counter.
    const fresh = await otp.issue(userId);
    await otp.verify(userId, fresh.code);
  });

  it("enforces the resend cooldown window", async () => {
    const issued = await otp.issue(userId);
    const remaining = await otp.remainingCooldownSeconds(userId);
    expect(remaining).toBeGreaterThan(0);
    expect(remaining).toBeLessThanOrEqual(config.OTP_RESEND_COOLDOWN_SECONDS);

    // Simulate time passing for every OTP row of this user.
    await service.emailVerificationOtp.updateMany({
      where: { userId },
      data: { sentAt: new Date(Date.now() - 61_000) },
    });
    expect(await otp.remainingCooldownSeconds(userId)).toBe(0);
    void issued;
  });

  it("returns OTP_EXPIRED when there is no active OTP at all", async () => {
    const issued = await otp.issue(userId);
    await otp.verify(userId, issued.code);
    const error = await expectOtpError(otp.verify(userId, "123456"));
    expect(error.code).toBe("OTP_EXPIRED");
  });
});
