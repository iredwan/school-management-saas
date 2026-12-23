import { existsSync } from "node:fs";

/**
 * Loads the first existing `.env` candidate into `process.env` using Node's
 * built-in loader (no dotenv dependency). Existing process environment
 * variables always win — production configuration comes from the platform.
 * Same candidate order as prisma.config.ts: cwd `.env`, then parent `.env`.
 */
export function loadEnvFiles(
  candidates: readonly string[] = [".env", "../.env"],
): string | undefined {
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return candidate;
    }
  }
  return undefined;
}
