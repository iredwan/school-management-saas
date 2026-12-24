import type { Readable } from "node:stream";

/**
 * Storage abstraction (P6-02, TRD §3.7, ADR-013). The MVP ships exactly one
 * implementation — the local driver on the host's private disk. There is no
 * object storage, no signed URL and no direct static file serving: callers
 * stream bytes in (`put`) and out (`open`) through this interface.
 */
export interface StoredObject {
  readonly stream: Readable;
  readonly bytes: number;
}

export interface StorageDriver {
  /**
   * Stores `source` under `key` (a random, never user-derived name) and
   * returns the number of bytes written. The write is atomic: on failure no
   * partial object is left behind.
   */
  put(key: string, source: Readable | Buffer | Uint8Array): Promise<number>;
  /** Opens the stored object for reading, or `null` when it does not exist. */
  open(key: string): Promise<StoredObject | null>;
  /** Removes the object; returns whether it existed. */
  remove(key: string): Promise<boolean>;
  exists(key: string): Promise<boolean>;
  /** Lists every stored (non-temporary) key, for orphan reconciliation. */
  list(): Promise<string[]>;
}

/** DI token for the configured storage driver (`@Inject(STORAGE_DRIVER)`). */
export const STORAGE_DRIVER = Symbol("STORAGE_DRIVER");

/** Invalid storage configuration (thrown at boot, process exits). */
export class StorageConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageConfigError";
  }
}

/** A storage key that is malformed or attempts path traversal (S-10). */
export class StorageKeyError extends Error {
  constructor(message = "Invalid storage key.") {
    super(message);
    this.name = "StorageKeyError";
  }
}

/** The storage disk is below the free-space threshold (TRD §3.7 #6). */
export class StorageFullError extends Error {
  constructor(message = "Storage is full. Contact the platform operator.") {
    super(message);
    this.name = "StorageFullError";
  }
}
