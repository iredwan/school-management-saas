import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import {
  NextIntlClientProvider,
  createTranslator,
  useTranslations,
} from "next-intl";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, LOCALE_COOKIE, parseLocale } from "@/i18n/locale";
import bn from "@/i18n/messages/bn.json";
import en from "@/i18n/messages/en.json";

type Catalog = { [key: string]: string | Catalog };

function flatten(catalog: Catalog, prefix = ""): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(catalog)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      result[path] = value;
    } else {
      Object.assign(result, flatten(value, path));
    }
  }
  return result;
}

const bnKeys = flatten(bn as Catalog);
const enKeys = flatten(en as Catalog);

describe("message catalogs (03_UI_Spec §7)", () => {
  it("bn and en have identical key sets with non-empty values", () => {
    expect(Object.keys(bnKeys).sort()).toEqual(Object.keys(enKeys).sort());
    for (const [key, value] of Object.entries(bnKeys)) {
      expect(value.trim(), `bn:${key}`).not.toBe("");
    }
    for (const [key, value] of Object.entries(enKeys)) {
      expect(value.trim(), `en:${key}`).not.toBe("");
    }
  });

  it("placeholders match across locales", () => {
    const placeholders = (value: string) =>
      [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    for (const key of Object.keys(bnKeys)) {
      expect(placeholders(bnKeys[key] ?? ""), key).toEqual(
        placeholders(enKeys[key] ?? ""),
      );
    }
  });

  it("defaults to bn and accepts only known locales", () => {
    expect(DEFAULT_LOCALE).toBe("bn");
    expect(parseLocale(undefined)).toBe("bn");
    expect(parseLocale("xx")).toBe("bn");
    expect(parseLocale("en")).toBe("en");
    expect(LOCALE_COOKIE).toBe("sms_locale");
  });

  it("switching locale updates the rendered UI", () => {
    function Greeting() {
      const t = useTranslations("auth.login");
      return <p>{t("title")}</p>;
    }
    const { unmount } = render(
      <NextIntlClientProvider locale="bn" messages={bn}>
        <Greeting />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText(bn.auth.login.title)).toBeTruthy();
    unmount();

    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <Greeting />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText("Sign in")).toBeTruthy();
  });

  it("fails loudly on a missing key", () => {
    const t = createTranslator({
      locale: "en",
      messages: en,
      onError(error) {
        throw error;
      },
    });
    expect(() => t("auth.login.doesNotExist" as never)).toThrow();
    expect(() => t("common.appName" as never)).not.toThrow();
  });
});

describe("no literals in JSX (message-key lint)", () => {
  const SRC = resolve(process.cwd(), "src");
  const USER_FACING_ATTRIBUTES = new Set([
    "aria-label",
    "title",
    "placeholder",
    "alt",
    "aria-placeholder",
    "aria-description",
  ]);
  const HAS_LETTERS = /[\p{L}]/u;

  function walk(dir: string): string[] {
    const entries: string[] = [];
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) entries.push(...walk(full));
      else if (name.endsWith(".tsx")) entries.push(full);
    }
    return entries;
  }

  it("every visible string comes from the catalog", () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const source = ts.createSourceFile(
        file,
        readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );
      const report = (node: ts.Node, text: string) => {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart());
        offenders.push(`${relative(SRC, file)}:${line + 1} "${text}"`);
      };
      const visit = (node: ts.Node) => {
        if (ts.isJsxText(node)) {
          const text = node.text.trim();
          if (text && HAS_LETTERS.test(text)) report(node, text);
        }
        if (
          ts.isJsxAttribute(node) &&
          node.name.getText(source) &&
          USER_FACING_ATTRIBUTES.has(node.name.getText(source)) &&
          node.initializer &&
          ts.isStringLiteral(node.initializer) &&
          HAS_LETTERS.test(node.initializer.text)
        ) {
          report(node, node.initializer.text);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(offenders).toEqual([]);
  });
});
