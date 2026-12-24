import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertStorageRoot,
  LocalStorageDriver,
} from "./local-storage.driver.js";
import {
  StorageConfigError,
  StorageKeyError,
  type StoredObject,
} from "./storage.types.js";

/**
 * P6-02 contract tests for the local storage driver (TRD §3.7, ADR-013):
 * boot validation of the private directory and path-traversal protection.
 */

let root = "";
let outside = "";
let driver: LocalStorageDriver;

async function readAll(stored: StoredObject | null): Promise<string> {
  if (stored === null) throw new Error("expected a stored object");
  const chunks: Buffer[] = [];
  for await (const chunk of stored.stream) {
    chunks.push(Buffer.from(chunk as Buffer));
  }
  return Buffer.concat(chunks).toString("utf8");
}

beforeAll(() => {
  const base = mkdtempSync(join(tmpdir(), "sms-storage-test-"));
  root = join(base, "storage-private");
  outside = join(base, "outside");
  mkdirSync(root);
  mkdirSync(outside);
  writeFileSync(join(outside, "secret.txt"), "top secret");
  driver = new LocalStorageDriver(root);
});

afterAll(() => {
  rmSync(join(root, ".."), { recursive: true, force: true });
});

describe("P6-02: boot validation of STORAGE_LOCAL_DIR (TRD §3.7 #1)", () => {
  it("accepts an existing absolute private directory", () => {
    expect(assertStorageRoot(root)).toBe(root);
  });

  it("rejects a relative path", () => {
    expect(() => assertStorageRoot("storage-private")).toThrow(
      StorageConfigError,
    );
  });

  it("rejects a directory that does not exist", () => {
    expect(() => assertStorageRoot(join(root, "missing-dir"))).toThrow(
      /does not exist/,
    );
  });

  it("rejects a file instead of a directory", () => {
    expect(() => assertStorageRoot(join(outside, "secret.txt"))).toThrow(
      /not a directory/,
    );
  });

  it("rejects a path under a web/public root", () => {
    const publicDir = join(outside, "public");
    mkdirSync(publicDir);
    expect(() => assertStorageRoot(publicDir)).toThrow(/web\/public root/);
  });
});

describe("P6-02: contract behaviour of the local driver", () => {
  it("stores, reads, lists and removes a random key", async () => {
    const key = "storage-key-0001";
    const bytes = await driver.put(key, Buffer.from("hello storage"));
    expect(bytes).toBe(13);
    expect(await driver.exists(key)).toBe(true);
    const stored = await driver.open(key);
    expect(stored).not.toBeNull();
    expect(stored?.bytes).toBe(13);
    expect(await readAll(stored)).toBe("hello storage");
    expect(await driver.list()).toContain(key);

    expect(await driver.remove(key)).toBe(true);
    expect(await driver.remove(key)).toBe(false);
    expect(await driver.open(key)).toBeNull();
    expect(await driver.exists(key)).toBe(false);
  });

  it("streams a readable into storage", async () => {
    const key = "stream-key-0002";
    const chunks = [Buffer.from("abc"), Buffer.from("def")];
    const written = await driver.put(key, Readable.from(chunks));
    expect(written).toBe(6);
    expect(await readAll(await driver.open(key))).toBe("abcdef");
  });

  it("never lists or leaks its temporary directory", async () => {
    expect(await driver.list()).not.toContain(".tmp");
  });
});

describe("P6-02: path traversal is impossible (S-10, TRD §3.7 #2)", () => {
  const badKeys = [
    "../outside/secret.txt",
    "..\\outside\\secret.txt",
    "/etc/passwd",
    "C:\\Windows\\win.ini",
    "sub/dir/key",
    "sub\\dir\\key",
    "key%2e%2e%2fsecret",
    "..",
    ".",
    "",
    "  ",
    "short",
    "key.with.dots",
    "key with spaces",
    "a".repeat(200),
    "%2e%2e%2ftest",
  ];

  for (const key of badKeys) {
    it(`rejects ${JSON.stringify(key)} on every operation`, async () => {
      await expect(driver.open(key)).rejects.toBeInstanceOf(StorageKeyError);
      await expect(driver.exists(key)).rejects.toBeInstanceOf(StorageKeyError);
      await expect(driver.remove(key)).rejects.toBeInstanceOf(StorageKeyError);
      await expect(driver.put(key, Buffer.from("x"))).rejects.toBeInstanceOf(
        StorageKeyError,
      );
    });
  }

  it("leaves a file outside the root untouched", () => {
    expect(existsSync(join(outside, "secret.txt"))).toBe(true);
  });
});
