import { Logger } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { testConfig } from "../../config/test-config.js";
import {
  existingAccountEmail,
  invitationEmail,
  passwordChangedEmail,
  passwordResetEmail,
  verificationOtpEmail,
} from "./mail.templates.js";
import { MailService, type MailTransport } from "./mail.service.js";

// P3-02: transactional email templates (bn/en) and MailService behaviour
// (test-double transport; no SMTP needed).

const CODE = "482913";
const RESET_URL = "http://localhost:3000/reset-password?token=reset-token-abc";

describe("P3-02: mail templates (bn and en)", () => {
  it("renders verification OTP emails with code, ttl and ignore notice", () => {
    for (const locale of ["bn", "en"] as const) {
      const mail = verificationOtpEmail(locale, {
        name: "Rahim",
        code: CODE,
        ttlMinutes: 10,
      });
      expect(mail.text).toContain(CODE);
      expect(mail.text).toContain("10");
      expect(mail.text).toContain("Rahim");
      expect(mail.html).toContain(CODE);
      expect(mail.subject.length).toBeGreaterThan(5);
      expect(mail.text.toLowerCase()).toContain(
        locale === "bn" ? "উপেক্ষা" : "ignore",
      );
      expect(mail.text).not.toContain("<script>");
    }
    expect(
      verificationOtpEmail("bn", { name: "Rahim", code: CODE, ttlMinutes: 10 })
        .subject,
    ).not.toBe(
      verificationOtpEmail("en", { name: "Rahim", code: CODE, ttlMinutes: 10 })
        .subject,
    );
  });

  it("escapes HTML in names (no HTML injection through mail)", () => {
    const mail = passwordChangedEmail("en", {
      name: '<script>alert("x")</script>',
    });
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("&lt;script&gt;");
    expect(mail.text).toContain("<script>"); // plain text keeps raw text
  });

  it("renders reset, invitation, password-changed and existing-account mails", () => {
    const reset = passwordResetEmail("en", {
      name: "Rahim",
      resetUrl: RESET_URL,
      ttlMinutes: 30,
    });
    expect(reset.text).toContain(RESET_URL);
    expect(reset.text).toContain("30");
    expect(reset.html).toContain("reset-password?token=reset-token-abc");

    const invite = invitationEmail("bn", {
      name: "Karim",
      schoolName: "Dhaka Model School",
      inviterName: "Admin",
      roleLabel: "শিক্ষক",
      acceptUrl: "http://localhost:3000/accept-invite?token=invite-token",
      ttlHours: 72,
    });
    expect(invite.text).toContain("Dhaka Model School");
    expect(invite.text).toContain("72");
    expect(invite.text).toContain("http://localhost:3000/accept-invite");

    const changed = passwordChangedEmail("en", {
      name: "Rahim",
      changedAt: new Date("2026-12-23T10:00:00.000Z"),
    });
    expect(changed.text).toContain("2026-12-23T10:00:00.000Z");
    expect(changed.text.toLowerCase()).toContain("password was changed");

    const existing = existingAccountEmail("en", { resetUrl: RESET_URL });
    expect(existing.text).toContain(RESET_URL);
    expect(existing.text.toLowerCase()).toContain("already exists");
  });
});

describe("P3-02: MailService", () => {
  function buildService(transport: MailTransport): MailService {
    return new MailService(testConfig(), transport);
  }

  it("sends through the transport with the configured From header and locale", async () => {
    const sent: Array<{
      from: string;
      to: string;
      subject: string;
      text: string;
      html?: string;
    }> = [];
    const service = buildService({
      sendMail: async (message) => {
        sent.push(message);
        return { accepted: [message.to] };
      },
    });
    await service.sendVerificationOtp("user@example.test", "bn", {
      name: "Rahim",
      code: CODE,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("user@example.test");
    expect(sent[0]?.text).toContain(CODE);
    expect(sent[0]?.from).toContain("no-reply@sms.local");
    expect(sent[0]?.subject).toContain("ইমেইল যাচাইকরণ");
  });

  it("retries once and reports failure without leaking the OTP or recipient in logs", async () => {
    const warn = vi
      .spyOn(Logger.prototype, "warn")
      .mockImplementation(() => {});
    let attempts = 0;
    const service = buildService({
      sendMail: async () => {
        attempts += 1;
        throw new Error("smtp unavailable");
      },
    });
    const ok = await service.sendVerificationOtp("user@example.test", "en", {
      name: "Rahim",
      code: CODE,
    });
    expect(ok).toBe(false);
    expect(attempts).toBe(2);
    const logged = warn.mock.calls.map((call) => call.join(" ")).join("\n");
    expect(logged).toContain("mail delivery failed");
    expect(logged).not.toContain(CODE);
    expect(logged).not.toContain("user@example.test");
    warn.mockRestore();
  });

  it("succeeds when a retry works", async () => {
    let calls = 0;
    const service = buildService({
      sendMail: async () => {
        calls += 1;
        if (calls === 1) throw new Error("transient");
        return { accepted: [] };
      },
    });
    expect(
      await service.sendPasswordReset("user@example.test", "en", {
        name: "Rahim",
        resetUrl: RESET_URL,
      }),
    ).toBe(true);
    expect(calls).toBe(2);
  });

  it("never logs the reset token or OTP on success or failure", async () => {
    const spies = [
      vi.spyOn(Logger.prototype, "log").mockImplementation(() => {}),
      vi.spyOn(Logger.prototype, "warn").mockImplementation(() => {}),
      vi.spyOn(Logger.prototype, "error").mockImplementation(() => {}),
      vi.spyOn(Logger.prototype, "debug").mockImplementation(() => {}),
    ];
    const failing = buildService({
      sendMail: async () => {
        throw new Error("timeout");
      },
    });
    await failing.sendPasswordReset("user@example.test", "en", {
      name: "Rahim",
      resetUrl: RESET_URL,
    });
    await failing.sendVerificationOtp("user@example.test", "en", {
      name: "Rahim",
      code: CODE,
    });
    const logged = spies
      .flatMap((spy) => spy.mock.calls)
      .flat()
      .map((part) => String(part))
      .join("\n");
    expect(logged).not.toContain(CODE);
    expect(logged).not.toContain("reset-token-abc");
    for (const spy of spies) spy.mockRestore();
  });
});
