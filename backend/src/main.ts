import { NestFactory } from "@nestjs/core";
import { Logger } from "nestjs-pino";
import { AppModule } from "./app.module.js";
import { configureApp } from "./bootstrap/configure-app.js";
import { requestIdMiddleware } from "./common/http/request-id.js";
import {
  EnvValidationError,
  parseEnv,
  type AppConfig,
} from "./config/env.schema.js";
import { loadEnvFiles } from "./config/load-env.js";
import { setupOpenApi } from "./openapi/openapi.js";

/** Validates the environment before Nest boots (clean fail-fast message). */
function loadConfig(): AppConfig {
  loadEnvFiles();
  return parseEnv(process.env);
}

async function bootstrap(): Promise<void> {
  let config: AppConfig;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof EnvValidationError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
      return;
    }
    throw error;
  }

  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    // configureApp installs the explicit 1 MB JSON/urlencoded parsers.
    bodyParser: false,
  });
  // Request-id middleware runs first so every response (including early
  // parser/security rejections) carries X-Request-Id and logs correlate.
  app.use(requestIdMiddleware);
  configureApp(app, config);
  // Swagger UI at /api/docs in non-production only (P2-11).
  setupOpenApi(app, config);
  app.useLogger(app.get(Logger));
  // Lets the process signals close the app, so PrismaService.onModuleDestroy
  // disconnects the pool.
  app.enableShutdownHooks();
  await app.listen(config.PORT);
}

void bootstrap();
