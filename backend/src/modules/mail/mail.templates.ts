export type MailLocale = "bn" | "en";

export interface RenderedMail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function htmlShell(title: string, body: string): string {
  return `<!doctype html><html><body style="font-family:system-ui,sans-serif;line-height:1.5"><h2>${escapeHtml(
    title,
  )}</h2>${body}</body></html>`;
}

const APP_NAME = "School Management";

export interface OtpTemplateParams {
  readonly name: string;
  readonly code: string;
  readonly ttlMinutes: number;
}

/** Email-verification OTP (never a login credential — only proves the email). */
export function verificationOtpEmail(
  locale: MailLocale,
  params: OtpTemplateParams,
): RenderedMail {
  const safeName = params.name;
  if (locale === "bn") {
    return {
      subject: `${APP_NAME}: ইমেইল যাচাইকরণ কোড`,
      text: [
        `${safeName},`,
        "",
        `আপনার ইমেইল যাচাই করার কোড: ${params.code}`,
        `এই কোড ${params.ttlMinutes} মিনিট পর্যন্ত বৈধ।`,
        "কোডটি কারও সাথে শেয়ার করবেন না।",
        "আপনি এই অনুরোধ না করে থাকলে ইমেইলটি উপেক্ষা করুন।",
      ].join("\n"),
      html: htmlShell(
        "ইমেইল যাচাইকরণ",
        `<p>${escapeHtml(safeName)},</p><p>আপনার ইমেইল যাচাই করার কোড:</p><p style="font-size:24px;letter-spacing:4px"><strong>${escapeHtml(
          params.code,
        )}</strong></p><p>এই কোড ${params.ttlMinutes} মিনিট পর্যন্ত বৈধ। কোডটি কারও সাথে শেয়ার করবেন না।</p><p>আপনি এই অনুরোধ না করে থাকলে ইমেইলটি উপেক্ষা করুন।</p>`,
      ),
    };
  }
  return {
    subject: `${APP_NAME}: verify your email`,
    text: [
      `Hi ${safeName},`,
      "",
      `Your email verification code is: ${params.code}`,
      `This code is valid for ${params.ttlMinutes} minutes.`,
      "Never share this code with anyone.",
      "If you did not request this, please ignore this email.",
    ].join("\n"),
    html: htmlShell(
      "Verify your email",
      `<p>Hi ${escapeHtml(safeName)},</p><p>Your email verification code is:</p><p style="font-size:24px;letter-spacing:4px"><strong>${escapeHtml(
        params.code,
      )}</strong></p><p>This code is valid for ${params.ttlMinutes} minutes. Never share it with anyone.</p><p>If you did not request this, please ignore this email.</p>`,
    ),
  };
}

export interface PasswordResetTemplateParams {
  readonly name: string;
  readonly resetUrl: string;
  readonly ttlMinutes: number;
}

export function passwordResetEmail(
  locale: MailLocale,
  params: PasswordResetTemplateParams,
): RenderedMail {
  if (locale === "bn") {
    return {
      subject: `${APP_NAME}: পাসওয়ার্ড রিসেট`,
      text: [
        `${params.name},`,
        "",
        "আপনার পাসওয়ার্ড রিসেট করার অনুরোধ পাওয়া গেছে:",
        params.resetUrl,
        `এই লিংকটি ${params.ttlMinutes} মিনিট পর্যন্ত বৈধ এবং একবারই ব্যবহার করা যাবে।`,
        "আপনি অনুরোধ না করে থাকলে এই ইমেইল উপেক্ষা করুন; আপনার পাসওয়ার্ড বদলাবে না।",
      ].join("\n"),
      html: htmlShell(
        "পাসওয়ার্ড রিসেট",
        `<p>${escapeHtml(params.name)},</p><p>আপনার পাসওয়ার্ড রিসেট করার লিংক:</p><p><a href="${escapeHtml(
          params.resetUrl,
        )}">${escapeHtml(
          params.resetUrl,
        )}</a></p><p>লিংকটি ${params.ttlMinutes} মিনিট পর্যন্ত বৈধ এবং একবারই ব্যবহারযোগ্য।</p><p>আপনি অনুরোধ না করে থাকলে ইমেইলটি উপেক্ষা করুন।</p>`,
      ),
    };
  }
  return {
    subject: `${APP_NAME}: reset your password`,
    text: [
      `Hi ${params.name},`,
      "",
      "We received a request to reset your password:",
      params.resetUrl,
      `This link is valid for ${params.ttlMinutes} minutes and can be used once.`,
      "If you did not request this, ignore this email — your password will not change.",
    ].join("\n"),
    html: htmlShell(
      "Reset your password",
      `<p>Hi ${escapeHtml(params.name)},</p><p>Use this link to reset your password:</p><p><a href="${escapeHtml(
        params.resetUrl,
      )}">${escapeHtml(
        params.resetUrl,
      )}</a></p><p>The link is valid for ${params.ttlMinutes} minutes and can be used once.</p><p>If you did not request this, ignore this email.</p>`,
    ),
  };
}

export interface InvitationTemplateParams {
  readonly name?: string;
  readonly schoolName: string;
  readonly inviterName?: string;
  readonly roleLabel: string;
  readonly acceptUrl: string;
  readonly ttlHours: number;
}

export function invitationEmail(
  locale: MailLocale,
  params: InvitationTemplateParams,
): RenderedMail {
  const greeting =
    params.name ?? (locale === "bn" ? "সম্মানিত ব্যবহারকারী" : "Hello");
  if (locale === "bn") {
    return {
      subject: `${APP_NAME}: ${params.schoolName}-এ যোগদানের আমন্ত্রণ`,
      text: [
        `${greeting},`,
        "",
        `আপনাকে ${params.schoolName}-এ ${params.roleLabel} হিসেবে যোগদানের আমন্ত্রণ জানানো হয়েছে।`,
        params.inviterName ? `আমন্ত্রণকারী: ${params.inviterName}` : "",
        `আমন্ত্রণ গ্রহণ করুন: ${params.acceptUrl}`,
        `এই আমন্ত্রণ ${params.ttlHours} ঘণ্টা পর্যন্ত বৈধ।`,
      ]
        .filter((line) => line !== "")
        .join("\n"),
      html: htmlShell(
        "আমন্ত্রণ",
        `<p>${escapeHtml(greeting)},</p><p>আপনাকে ${escapeHtml(
          params.schoolName,
        )}-এ ${escapeHtml(params.roleLabel)} হিসেবে যোগদানের আমন্ত্রণ জানানো হয়েছে।</p><p><a href="${escapeHtml(
          params.acceptUrl,
        )}">আমন্ত্রণ গ্রহণ করুন</a></p><p>এই আমন্ত্রণ ${params.ttlHours} ঘণ্টা পর্যন্ত বৈধ।</p>`,
      ),
    };
  }
  return {
    subject: `${APP_NAME}: invitation to join ${params.schoolName}`,
    text: [
      `${greeting},`,
      "",
      `You have been invited to join ${params.schoolName} as ${params.roleLabel}.`,
      params.inviterName ? `Invited by: ${params.inviterName}` : "",
      `Accept the invitation: ${params.acceptUrl}`,
      `This invitation is valid for ${params.ttlHours} hours.`,
    ]
      .filter((line) => line !== "")
      .join("\n"),
    html: htmlShell(
      "Invitation",
      `<p>${escapeHtml(
        greeting,
      )},</p><p>You have been invited to join ${escapeHtml(
        params.schoolName,
      )} as ${escapeHtml(params.roleLabel)}.</p><p><a href="${escapeHtml(
        params.acceptUrl,
      )}">Accept the invitation</a></p><p>This invitation is valid for ${params.ttlHours} hours.</p>`,
    ),
  };
}

export interface PasswordChangedTemplateParams {
  readonly name: string;
  readonly changedAt?: Date;
}

export function passwordChangedEmail(
  locale: MailLocale,
  params: PasswordChangedTemplateParams,
): RenderedMail {
  const when = (params.changedAt ?? new Date()).toISOString();
  if (locale === "bn") {
    return {
      subject: `${APP_NAME}: পাসওয়ার্ড পরিবর্তন হয়েছে`,
      text: [
        `${params.name},`,
        "",
        "আপনার অ্যাকাউন্টের পাসওয়ার্ড পরিবর্তন করা হয়েছে।",
        `সময় (UTC): ${when}`,
        "আপনি না করে থাকলে অবিলম্বে আপনার স্কুল অ্যাডমিনের সাথে যোগাযোগ করুন।",
      ].join("\n"),
      html: htmlShell(
        "পাসওয়ার্ড পরিবর্তন হয়েছে",
        `<p>${escapeHtml(
          params.name,
        )},</p><p>আপনার অ্যাকাউন্টের পাসওয়ার্ড পরিবর্তন করা হয়েছে।</p><p>সময় (UTC): ${escapeHtml(
          when,
        )}</p><p>আপনি না করে থাকলে অবিলম্বে আপনার স্কুল অ্যাডমিনের সাথে যোগাযোগ করুন।</p>`,
      ),
    };
  }
  return {
    subject: `${APP_NAME}: your password was changed`,
    text: [
      `Hi ${params.name},`,
      "",
      "Your account password was changed.",
      `Time (UTC): ${when}`,
      "If this wasn't you, contact your school admin immediately.",
    ].join("\n"),
    html: htmlShell(
      "Password changed",
      `<p>${escapeHtml(
        params.name,
      )},</p><p>Your account password was changed.</p><p>Time (UTC): ${escapeHtml(
        when,
      )}</p><p>If this wasn't you, contact your school admin immediately.</p>`,
    ),
  };
}

export interface ExistingAccountTemplateParams {
  readonly resetUrl: string;
}

/**
 * Sent when someone tries to register an already-registered email. The HTTP
 * response stays generic; this email explains the situation to the owner.
 */
export function existingAccountEmail(
  locale: MailLocale,
  params: ExistingAccountTemplateParams,
): RenderedMail {
  if (locale === "bn") {
    return {
      subject: `${APP_NAME}: আপনার ইমেইল দিয়ে ইতিমধ্যে অ্যাকাউন্ট আছে`,
      text: [
        "কেউ এই ইমেইল দিয়ে নিবন্ধনের চেষ্টা করেছেন, কিন্তু এই ইমেইলে ইতিমধ্যে একটি অ্যাকাউন্ট আছে।",
        "আপনি না করে থাকলে এই ইমেইল উপেক্ষা করুন।",
        `পাসওয়ার্ড ভুলে গেলে রিসেট করুন: ${params.resetUrl}`,
      ].join("\n"),
      html: htmlShell(
        "অ্যাকাউন্ট ইতিমধ্যে আছে",
        `<p>কেউ এই ইমেইল দিয়ে নিবন্ধনের চেষ্টা করেছেন, কিন্তু এই ইমেইলে ইতিমধ্যে একটি অ্যাকাউন্ট আছে।</p><p>আপনি না করে থাকলে এই ইমেইল উপেক্ষা করুন।</p><p><a href="${escapeHtml(
          params.resetUrl,
        )}">পাসওয়ার্ড রিসেট করুন</a></p>`,
      ),
    };
  }
  return {
    subject: `${APP_NAME}: an account already uses this email`,
    text: [
      "Someone tried to register with this email, but an account already exists.",
      "If this wasn't you, ignore this email.",
      `Forgot your password? Reset it: ${params.resetUrl}`,
    ].join("\n"),
    html: htmlShell(
      "Account already exists",
      `<p>Someone tried to register with this email, but an account already exists.</p><p>If this wasn't you, ignore this email.</p><p><a href="${escapeHtml(
        params.resetUrl,
      )}">Reset your password</a></p>`,
    ),
  };
}
