import { existsSync } from "node:fs";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";

// Bootstrap env loading with the same candidate pattern as prisma.config.ts
// (no dotenv package). P2-01 replaces this with the ConfigModule / Zod env
// schema (TRD §8); until then PrismaService needs DATABASE_URL from .env.
for (const candidate of [".env", "../.env"]) {
  if (existsSync(candidate)) {
    process.loadEnvFile(candidate);
    break;
  }
}

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  // Lets the process signals close the app, so PrismaService.onModuleDestroy
  // disconnects the pool.
  app.enableShutdownHooks();
  await app.listen(4000);
}

void bootstrap();
