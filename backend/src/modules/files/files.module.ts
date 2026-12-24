import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Module } from "@nestjs/common";
import { MulterModule } from "@nestjs/platform-express";
import { diskStorage } from "multer";
import { AuditModule } from "../../common/audit/audit.module.js";
import { APP_CONFIG, type AppConfig } from "../../config/env.schema.js";
import { DatabaseModule } from "../../database/database.module.js";
import { StorageModule } from "../../storage/storage.module.js";
import { FilesController } from "./files.controller.js";
import { FilesRepository } from "./files.repository.js";
import { FilesService } from "./files.service.js";

/**
 * Files module (P6-03…P6-06). Multer streams each upload into a temporary
 * file under the private storage root with the configured size limit
 * (`UPLOAD_MAX_BYTES`) — nothing is held in memory during the transfer and a
 * rejected upload can never exceed the limit.
 */
@Module({
  imports: [
    DatabaseModule,
    StorageModule,
    AuditModule,
    MulterModule.registerAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => {
        const tempDir = join(config.STORAGE_LOCAL_DIR, ".tmp");
        mkdirSync(tempDir, { recursive: true });
        return {
          storage: diskStorage({
            destination: tempDir,
            filename: (_req, _file, callback) =>
              callback(null, `${randomUUID()}.upload`),
          }),
          limits: {
            fileSize: config.UPLOAD_MAX_BYTES,
            files: 1,
            fields: 5,
            parts: 8,
          },
        };
      },
    }),
  ],
  controllers: [FilesController],
  providers: [FilesRepository, FilesService],
  exports: [FilesService],
})
export class FilesModule {}
