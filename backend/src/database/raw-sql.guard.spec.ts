import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// P1-08b guard test: raw SQL calls may only appear in
// backend/src/database/tenant-raw.ts (ADR-012). ESLint enforces the same
// boundary statically (eslint.config.mjs); this AST-based test keeps the rule
// fail-closed even if the ESLint config is changed or bypassed. It parses the
// sources with the TypeScript compiler, so prose in comments does not count.

const srcDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const generatedDir = resolve(srcDir, "generated");
const allowedFile = resolve(srcDir, "database/tenant-raw.ts");

const RAW_SQL_MEMBERS = new Set([
  ["$", "queryRaw"].join(""),
  ["$", "executeRaw"].join(""),
  ["$", "queryRawUnsafe"].join(""),
  ["$", "executeRawUnsafe"].join(""),
]);
const UNSAFE_SQL_MEMBERS = new Set([
  ["$", "queryRawUnsafe"].join(""),
  ["$", "executeRawUnsafe"].join(""),
]);

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (lstatSync(full).isDirectory()) {
      if (resolve(full) === generatedDir) continue;
      out.push(...listTsFiles(full));
    } else if (entry.endsWith(".ts")) {
      out.push(resolve(full));
    }
  }
  return out;
}

interface RawCall {
  line: number;
  name: string;
}

/** Every reference to a raw-SQL member (call, template tag, access, binding). */
function findRawCalls(file: string): RawCall[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.ES2023,
    true,
  );
  const hits: RawCall[] = [];
  const add = (node: ts.Node, name: string): void => {
    hits.push({
      line:
        source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      name,
    });
  };
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAccessExpression(node) &&
      RAW_SQL_MEMBERS.has(node.name.text)
    ) {
      add(node, node.name.text);
    } else if (
      ts.isElementAccessExpression(node) &&
      node.argumentExpression &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      RAW_SQL_MEMBERS.has(node.argumentExpression.text)
    ) {
      add(node, node.argumentExpression.text);
    } else if (ts.isBindingElement(node)) {
      const bindingName = node.propertyName ?? node.name;
      if (
        ts.isIdentifier(bindingName) &&
        RAW_SQL_MEMBERS.has(bindingName.text) &&
        !ts.isPropertyAssignment(node.parent)
      ) {
        add(node, bindingName.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hits;
}

describe("raw SQL boundary (ADR-012, P1-08b)", () => {
  const files = listTsFiles(srcDir);

  it("scans the backend sources (excluding the generated Prisma client)", () => {
    expect(files.length).toBeGreaterThan(0);
    expect(files).toContain(resolve(srcDir, "main.ts"));
    expect(files.some((file) => file.startsWith(generatedDir))).toBe(false);
  });

  it("tenant-raw.ts is the only file allowed to issue raw SQL", () => {
    expect(files).toContain(allowedFile);

    const violations: string[] = [];
    for (const file of files) {
      if (file === allowedFile) continue;
      const hits = findRawCalls(file);
      if (hits.length > 0) {
        violations.push(
          `${relative(srcDir, file)}:${hits.map((h) => `${h.line}(${h.name})`).join(",")} — move raw SQL to database/tenant-raw.ts`,
        );
      }
    }
    expect(violations).toEqual([]);
  });

  it("the *Unsafe variants are banned even in tenant-raw.ts", () => {
    const unsafe = findRawCalls(allowedFile).filter((hit) =>
      UNSAFE_SQL_MEMBERS.has(hit.name),
    );
    expect(unsafe).toEqual([]);
  });

  it("tenant-raw.ts actually contains the tagged-template raw calls", () => {
    const names = findRawCalls(allowedFile).map((hit) => hit.name);
    expect(names).toContain(["$", "executeRaw"].join(""));
    expect(names).toContain(["$", "queryRaw"].join(""));
  });
});
