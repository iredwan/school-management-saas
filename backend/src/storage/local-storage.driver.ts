import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import {
  accessSync,
  constants,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  statfsSync,
  unlinkSync,
} from "node:fs";
import { basename, isAbsolute, join, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import {
  StorageConfigError,
  StorageFullError,
  StorageKeyError,
  type StorageDriver,
  type StoredObject,
} from "./storage.types.js";

/**
 * Flat storage keys only: 8–128 characters of `[A-Za-z0-9_-]`, starting with
 * an alphanumeric. No separators, no dots, no percent-encoding — the service
 * generates keys from UUIDs, and anything else is rejected before it can
 * touch the filesystem (path traversal guard, S-10 / TRD §3.7 #2).
 */
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;

/** Directory names that would put private files under a web root. */
const FORBIDDEN_SEGMENTS = new Set([
  "public",
  "static",
  "htdocs",
  "www",
  "wwwroot",
  "webroot",
]);

/** Keep at least this much free disk space (TRD §3.7 #6). */
export const MIN_FREE_DISK_BYTES = 100 * 1024 * 1024;

const TEMP_DIR = ".tmp";

/**
 * Validates the configured storage root at boot (TRD §3.7 #1): it must be an
 * absolute path, outside any web/public root, and must exist and be writable.
 * Throwing here stops the Nest application from starting with a clear message.
 */
export function assertStorageRoot(rootDir: string): string {
  if (!isAbsolute(rootDir)) {
    throw new StorageConfigError(
      "STORAGE_LOCAL_DIR must be an absolute path outside any web root.",
    );
  }
  const resolved = resolve(rootDir);
  const segments = resolved
    .split(/[\\/]+/)
    .map((segment) => segment.toLowerCase());
  if (segments.some((segment) => FORBIDDEN_SEGMENTS.has(segment))) {
    throw new StorageConfigError(
      "STORAGE_LOCAL_DIR must not live under a web/public root.",
    );
  }
  let stats;
  try {
    stats = statSync(resolved);
  } catch {
    throw new StorageConfigError(
      "STORAGE_LOCAL_DIR does not exist. Create the directory before starting the server.",
    );
  }
  if (!stats.isDirectory()) {
    throw new StorageConfigError("STORAGE_LOCAL_DIR is not a directory.");
  }
  try {
    accessSync(resolved, constants.W_OK);
  } catch {
    throw new StorageConfigError("STORAGE_LOCAL_DIR is not writable.");
  }
  return resolved;
}

/**
 * Local disk driver (P6-02, ADR-013). Every object is one file directly under
 * the private root directory; temporary writes happen in `<root>/.tmp` and are
 * moved atomically into place, so a failed write can never leave a partial
 * object behind (P6-06 consistency).
 */
export class LocalStorageDriver implements StorageDriver {
  private readonly root: string;

  constructor(rootDir: string) {
    this.root = assertStorageRoot(rootDir);
    mkdirSync(join(this.root, TEMP_DIR), { recursive: true });
  }

  /** Resolves a key to an absolute path inside the root (or throws). */
  private pathFor(key: string): string {
    if (typeof key !== "string" || !KEY_PATTERN.test(key)) {
      throw new StorageKeyError();
    }
    const target = join(this.root, key);
    // Defence in depth: the resolved path must stay directly under the root.
    if (
      !target.startsWith(this.root + sep) ||
      basename(target) !== key ||
      target === this.root
    ) {
      throw new StorageKeyError();
    }
    return target;
  }

  private assertFreeSpace(neededBytes: number): void {
    try {
      const stats = statfsSync(this.root);
      const free = Number(stats.bavail) * Number(stats.bsize);
      if (Number.isFinite(free) && free - neededBytes < MIN_FREE_DISK_BYTES) {
        throw new StorageFullError();
      }
    } catch (error) {
      if (error instanceof StorageFullError) throw error;
      // statfs is unavailable on some filesystems; the write itself still
      // fails loudly if the disk is full.
    }
  }

  async put(
    key: string,
    source: Readable | Buffer | Uint8Array,
  ): Promise<number> {
    const target = this.pathFor(key);
    const temp = join(this.root, TEMP_DIR, `${randomUUID()}.part`);
    const stream =
      source instanceof Readable
        ? source
        : Readable.from([
            Buffer.isBuffer(source) ? source : Buffer.from(source),
          ]);
    const needed =
      Buffer.isBuffer(source) || source instanceof Uint8Array
        ? source.byteLength
        : 0;
    this.assertFreeSpace(needed);
    try {
      await pipeline(stream, createWriteStream(temp, { flags: "wx" }));
      const written = statSync(temp).size;
      renameSync(temp, target);
      return written;
    } catch (error) {
      try {
        unlinkSync(temp);
      } catch {
        // temp file already gone
      }
      throw error;
    }
  }

  async open(key: string): Promise<StoredObject | null> {
    const target = this.pathFor(key);
    let stats;
    try {
      stats = statSync(target);
    } catch {
      return null;
    }
    if (!stats.isFile()) return null;
    return { stream: createReadStream(target), bytes: stats.size };
  }

  async remove(key: string): Promise<boolean> {
    const target = this.pathFor(key);
    try {
      unlinkSync(target);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }

  async exists(key: string): Promise<boolean> {
    const target = this.pathFor(key);
    try {
      return statSync(target).isFile();
    } catch {
      return false;
    }
  }

  async list(): Promise<string[]> {
    const entries = readdirSync(this.root, { withFileTypes: true });
    const keys: string[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!KEY_PATTERN.test(entry.name)) continue;
      keys.push(entry.name);
    }
    return keys.sort();
  }
}
