import { Global, Module } from "@nestjs/common";
import { ConfigModule as NestConfigModule } from "@nestjs/config";
import { APP_CONFIG, parseEnv, type AppConfig } from "./env.schema.js";

/**
 * Global configuration module (P2-01, TRD §8).
 *
 * `@nestjs/config` loads `.env` / `../.env` when present (existing process
 * environment variables always win — important in production and CI, where
 * configuration comes from the platform, not a file). `parseEnv` then
 * validates the full TRD §8 schema with Zod and the validated, typed object is
 * exposed through the `APP_CONFIG` token (`@Inject(APP_CONFIG)`).
 *
 * Missing/invalid variables fail module construction → `NestFactory.create`
 * rejects with `EnvValidationError` → `main.ts` prints the reasons and exits 1.
 */
@Global()
@Module({
  imports: [
    NestConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: [".env", "../.env"],
    }),
  ],
  providers: [
    {
      provide: APP_CONFIG,
      useFactory: (): AppConfig => parseEnv(process.env),
    },
  ],
  exports: [APP_CONFIG],
})
export class AppConfigModule {}
