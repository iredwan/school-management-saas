import { expect, type Page } from "@playwright/test";

export const MAILPIT_URL = process.env.MAILPIT_URL ?? "http://localhost:8025";

interface MailpitMessage {
  ID: string;
  To: Array<{ Address: string }>;
  Subject?: string;
}

/** Polls the Mailpit API until a message for `email` arrives and returns its body text. */
export async function waitForMail(email: string): Promise<string> {
  const deadline = Date.now() + 20_000;
  let lastId: string | undefined;

  while (Date.now() < deadline) {
    const listResponse = await fetch(`${MAILPIT_URL}/api/v1/messages?limit=50`);
    if (listResponse.ok) {
      const list = (await listResponse.json()) as {
        messages?: MailpitMessage[];
      };
      const match = (list.messages ?? []).find((message) =>
        message.To.some(
          (recipient) =>
            recipient.Address.toLowerCase() === email.toLowerCase(),
        ),
      );
      if (match && match.ID !== lastId) {
        lastId = match.ID;
        const detailResponse = await fetch(
          `${MAILPIT_URL}/api/v1/message/${match.ID}`,
        );
        if (detailResponse.ok) {
          const detail = (await detailResponse.json()) as {
            Text?: string;
            HTML?: string;
          };
          return `${detail.Text ?? ""}\n${detail.HTML ?? ""}`;
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`No Mailpit message arrived for ${email}`);
}

export async function waitForCode(email: string): Promise<string> {
  const body = await waitForMail(email);
  const match = /\b(\d{6})\b/.exec(body);
  if (!match?.[1]) throw new Error(`No 6-digit code in the mail for ${email}`);
  return match[1];
}

export async function useEnglishLocale(
  page: Page,
  baseURL: string,
): Promise<void> {
  await page
    .context()
    .addCookies([{ name: "sms_locale", value: "en", url: baseURL }]);
}

/** Fills the 6-cell OtpInput. */
export async function fillOtp(page: Page, code: string): Promise<void> {
  const cells = page.getByRole("textbox");
  await expect(cells).toHaveCount(6);
  for (let index = 0; index < code.length; index += 1) {
    await cells.nth(index).fill(code[index] ?? "");
  }
}
