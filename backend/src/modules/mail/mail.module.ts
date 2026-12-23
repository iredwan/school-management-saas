import { Global, Module } from "@nestjs/common";
import nodemailer from "nodemailer";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import {
  MailService,
  MAIL_TRANSPORT,
  type MailTransport,
} from "./mail.service.js";

/**
 * Mail module (P3-02): nodemailer over SMTP (Mailpit in dev). Timeouts bound
 * slow providers; `MAIL_TRANSPORT` is overridable in tests with a capture
 * double. Global so any module can inject MailService.
 */
@Global()
@Module({
  providers: [
    {
      provide: MAIL_TRANSPORT,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): MailTransport => {
        const transporter = nodemailer.createTransport({
          host: config.SMTP_HOST,
          port: config.SMTP_PORT,
          secure: config.SMTP_SECURE,
          ...(config.SMTP_USER !== undefined
            ? {
                auth: {
                  user: config.SMTP_USER,
                  pass: config.SMTP_PASSWORD ?? "",
                },
              }
            : {}),
          connectionTimeout: 5_000,
          greetingTimeout: 5_000,
          socketTimeout: 10_000,
        });
        return {
          sendMail: (message) => transporter.sendMail(message),
        };
      },
    },
    MailService,
  ],
  exports: [MailService],
})
export class MailModule {}
