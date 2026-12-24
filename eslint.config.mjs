import js from "@eslint/js";
import tseslint from "typescript-eslint";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import nextPlugin from "@next/eslint-plugin-next";

// P1-08b (ADR-012, TRD §3.4 #5): raw SQL is only allowed in
// backend/src/database/tenant-raw.ts, which issues the tenant-context
// set_config statement. Everywhere else in backend/src the tenant-scoped
// Prisma client must be used (forTenant()/tenantTransaction()). The *Unsafe
// variants are forbidden outright.
const rawSqlSelectors = (names) =>
  names.map((name) => ({
    selector: `MemberExpression[property.name='${name}']`,
    message: `Raw SQL (${name}) is only allowed in backend/src/database/tenant-raw.ts (ADR-012, P1-08b). Use PrismaService.forTenant() or PrismaService.tenantTransaction() instead.`,
  }));

const unsafeSqlSelectors = (names) =>
  names.map((name) => ({
    selector: `MemberExpression[property.name='${name}']`,
    message: `The *Unsafe raw SQL variant (${name}) is forbidden outright (TRD §3.4 #5); use the tagged-template form.`,
  }));

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/coverage/**",
      "backend/src/generated/**",
      "storage-private/**",
      // Generated at build time from node_modules (P6-07 follow-up).
      "frontend/public/vendor/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["backend/src/**/*.ts"],
    ignores: ["backend/src/database/tenant-raw.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...rawSqlSelectors([
          "$queryRaw",
          "$executeRaw",
          "$queryRawUnsafe",
          "$executeRawUnsafe",
        ]),
      ],
    },
  },
  {
    files: ["backend/src/database/tenant-raw.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...unsafeSqlSelectors(["$queryRawUnsafe", "$executeRawUnsafe"]),
      ],
    },
  },
  {
    files: ["frontend/src/**/*.{ts,tsx}"],
    plugins: {
      "jsx-a11y": jsxA11y,
      "react-hooks": reactHooks,
      "@next/next": nextPlugin,
    },
    rules: {
      ...jsxA11y.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      ...nextPlugin.configs.recommended.rules,
      "@next/next/no-html-link-for-pages": ["error", "frontend/src/app"],
    },
  },
);
