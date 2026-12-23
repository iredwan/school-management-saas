import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { LOCALE_COOKIE, parseLocale } from "./locale";
import bn from "./messages/bn.json";
import en from "./messages/en.json";

export const MESSAGES = { bn, en } as const;

export default getRequestConfig(async () => {
  const store = await cookies();
  const locale = parseLocale(store.get(LOCALE_COOKIE)?.value);
  return {
    locale,
    messages: MESSAGES[locale],
    onError(error) {
      // A missing message key must be loud in every environment (P4-04 verify).
      throw error;
    },
  };
});
