import { LoggerModule } from "nestjs-pino";
import { AppConfigModule } from "../../config/config.module.js";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import { buildPinoHttpOptions } from "./logging.js";

/**
 * Application logging module (P2-02): pino-http middleware with redaction and
 * request-id logging. The level comes from the validated LOG_LEVEL config.
 */
export const AppLoggingModule = LoggerModule.forRootAsync({
  imports: [AppConfigModule],
  inject: [APP_CONFIG],
  useFactory: (config: AppConfig) => ({
    pinoHttp: buildPinoHttpOptions({ level: config.LOG_LEVEL }),
  }),
});
