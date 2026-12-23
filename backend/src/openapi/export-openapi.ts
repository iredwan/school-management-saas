import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../app.module.js";
import { configureApp } from "../bootstrap/configure-app.js";
import {
  EnvValidationError,
  parseEnv,
  type AppConfig,
} from "../config/env.schema.js";
import { loadEnvFiles } from "../config/load-env.js";
import { createOpenApiDocument } from "./openapi.js";

const here = dirname(fileURLToPath(import.meta.url));
// dist/openapi -> backend -> repo root
const repoRoot = resolve(here, "..", "..", "..");

/**
 * `openapi:export` CLI (P2-11): boots the app without listening, generates the
 * OpenAPI document and writes it to `docs/openapi.json` (override with
 * `OPENAPI_OUTPUT`). CI runs this after the build and fails when the
 * committed spec is stale.
 */
async function main(): Promise<void> {
  let config: AppConfig;
  try {
    loadEnvFiles();
    config = parseEnv(process.env);
  } catch (error) {
    if (error instanceof EnvValidationError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
      return;
    }
    throw error;
  }

  const app = await NestFactory.create(AppModule, { logger: false });
  configureApp(app, config);
  await app.init();
  try {
    const document = createOpenApiDocument(app);
    const outPath =
      process.env.OPENAPI_OUTPUT ?? resolve(repoRoot, "docs", "openapi.json");
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(document, null, 2)}\n`, "utf8");
    process.stdout.write(`openapi: wrote ${outPath}\n`);
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`openapi export failed: ${message}\n`);
  process.exitCode = 1;
});
