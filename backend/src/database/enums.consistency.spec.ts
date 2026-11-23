import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { dbEnumValues } from "@sms/contracts";

const here = dirname(fileURLToPath(import.meta.url));
const schemaPath = resolve(here, "../../prisma/schema.prisma");

function must<T>(value: T | undefined, message: string): T {
  if (value === undefined) {
    throw new Error(message);
  }
  return value;
}

function parsePrismaEnums(schemaSource: string): Map<string, string[]> {
  const enums = new Map<string, string[]>();
  const enumBlockPattern = /^enum\s+([A-Za-z][A-Za-z0-9_]*)\s*\{([^}]*)\}/gm;

  for (const match of schemaSource.matchAll(enumBlockPattern)) {
    const name = must(match[1], "enum block without a name");
    const body = must(match[2], "enum block without a body");
    expect(enums.has(name), `duplicate enum name in schema: ${name}`).toBe(
      false,
    );
    const values: string[] = [];
    const seen = new Set<string>();
    for (const rawLine of body.split(/\r?\n/)) {
      const line = rawLine
        .replace(/\/\/.*$/, "")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .trim();
      if (line === "") {
        continue;
      }
      const value = must(
        line.split(/\s+/)[0],
        `unparsable enum entry in ${name}`,
      );
      expect(seen.has(value), `duplicate value in enum ${name}: ${value}`).toBe(
        false,
      );
      seen.add(value);
      values.push(value);
    }
    expect(values.length, `enum ${name} has no values`).toBeGreaterThan(0);
    enums.set(name, values);
  }

  for (const [name, values] of enums) {
    expect(
      new Set(values).size,
      `duplicate values collapsed in enum ${name}`,
    ).toBe(values.length);
  }
  return enums;
}

describe("P1-02: Prisma enum <-> @sms/contracts consistency", () => {
  const prismaEnums = parsePrismaEnums(readFileSync(schemaPath, "utf8"));
  const contractNames = Object.keys(dbEnumValues).sort();

  it("parses exactly the eight expected enums from schema.prisma, by name", () => {
    const prismaNames = [...prismaEnums.keys()].sort();
    expect(prismaNames).toEqual(contractNames);
  });

  it("has no extra or missing enums on either side", () => {
    for (const name of contractNames) {
      expect(prismaEnums.has(name), `schema is missing enum ${name}`).toBe(
        true,
      );
    }
    for (const name of prismaEnums.keys()) {
      expect(
        dbEnumValues[name as keyof typeof dbEnumValues],
        `contracts is missing enum ${name}`,
      ).toBeDefined();
    }
  });

  it("has identical value sets for every enum", () => {
    for (const [name, contractValues] of Object.entries(dbEnumValues)) {
      const prismaValues = must(
        prismaEnums.get(name),
        `enum ${name} missing from schema`,
      );
      expect(prismaValues).toEqual([...contractValues]);
    }
  });

  it("detects a changed enum name as a mismatch (name-set guard)", () => {
    const renamed = new Map(prismaEnums);
    const firstName = must(
      [...renamed.keys()][0],
      "at least one enum expected",
    );
    const values = must(renamed.get(firstName), "enum values expected");
    renamed.delete(firstName);
    renamed.set(`renamed_${firstName}`, values);
    const names = [...renamed.keys()].sort();
    expect(names).not.toEqual(contractNames);
  });
});
