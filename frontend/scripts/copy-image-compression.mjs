// Copies the installed browser-image-compression script into `public/vendor/`
// so the FileDropzone worker can import it same-origin (no CDN, P6-07
// follow-up). Runs before `next dev` / `next build` from node_modules, so the
// served script always matches the installed package version — the output is
// generated and gitignored, never hand-copied.
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const frontendRoot = join(here, "..");
const require = createRequire(import.meta.url);

const packageJsonPath =
  require.resolve("browser-image-compression/package.json");
const pkg = JSON.parse(readFileSync(packageJsonPath, "utf8"));
const source = join(
  dirname(packageJsonPath),
  "dist",
  "browser-image-compression.js",
);

const outDir = join(frontendRoot, "public", "vendor");
mkdirSync(outDir, { recursive: true });
const target = join(outDir, "browser-image-compression.js");
copyFileSync(source, target);

process.stdout.write(
  `vendor: browser-image-compression ${pkg.version} -> public/vendor/browser-image-compression.js\n`,
);
