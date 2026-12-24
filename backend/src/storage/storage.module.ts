import { Module } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../config/env.schema.js";
import { LocalStorageDriver } from "./local-storage.driver.js";
import { STORAGE_DRIVER, type StorageDriver } from "./storage.types.js";

/**
 * Storage module (P6-02, ADR-013). Only the local driver exists in the MVP;
 * `STORAGE_DRIVER=local` is enforced by the env schema. The driver validates
 * the storage root while the module is being created, so a bad path stops the
 * process at boot with a clear message (TRD §3.7 #1).
 */
@Module({
  providers: [
    {
      provide: STORAGE_DRIVER,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): StorageDriver =>
        new LocalStorageDriver(config.STORAGE_LOCAL_DIR),
    },
  ],
  exports: [STORAGE_DRIVER],
})
export class StorageModule {}
