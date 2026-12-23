import { NestFactory } from "@nestjs/core";
import { Logger } from "nestjs-pino";
import { AppModule } from "./app.module.js";
import { requestIdMiddleware } from "./common/http/request-id.js";
import {
  EnvValidationError,
  parseEnv,
  type AppConfig,
} from "./config/env.schema.js";
import { loadEnvFiles } from "./config/load-env.js";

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

  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  // Request-id middleware runs before pino-http so logs carry the same id as
  // the X-Request-Id response header.
  app.use(requestIdMiddleware);
  app.useLogger(app.get(Logger));
  // Lets the process signals close the app, so PrismaService.onModuleDestroy
  // disconnects the pool.
  app.enableShutdownHooks();
  await app.listen(config.PORT);
}

void bootstrap();
