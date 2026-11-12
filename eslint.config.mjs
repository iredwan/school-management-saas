import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/coverage/**",
      "backend/src/generated/**",
      "storage-private/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
);
