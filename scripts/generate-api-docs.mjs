#!/usr/bin/env node
// P15-08 — generates docs/API.md from the committed docs/openapi.json.
import console from "node:console";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const spec = JSON.parse(
  readFileSync(resolve(root, "docs/openapi.json"), "utf8"),
);

const methods = ["get", "post", "put", "patch", "delete"];
const lines = [];
lines.push("# API — School Management SaaS");
lines.push("");
lines.push(
  "> **Generated from `docs/openapi.json` by `node scripts/generate-api-docs.mjs` (P15-08).**",
);
lines.push(
  "> Do not edit by hand — regenerate after changing controllers/contracts.",
);
lines.push(
  "> Interactive docs (dev only): `/api/docs`; prefix `/api/v1`; health probes at the root.",
);
lines.push("");
lines.push("## Conventions");
lines.push("");
lines.push(
  "- **Auth:** server-side session cookie `sms_sid` (`__Host-sms_sid` in production, HttpOnly, SameSite=Lax); no bearer tokens.",
);
lines.push(
  "- **CSRF:** cookie `sms_csrf` + header `X-CSRF-Token` from `GET /api/v1/auth/csrf` on every state-changing request; foreign Origin/Referer rejected.",
);
lines.push(
  "- **Success envelope:** `{ data, meta: { requestId } }`; lists add `{ items, page, pageSize, totalItems, totalPages }`; feeds add `{ items, nextCursor }`.",
);
lines.push(
  "- **Error envelope:** `{ error: { code, message, fieldErrors? }, meta: { requestId } }` with the 12 stable codes in `@sms/contracts/errors`.",
);
lines.push(
  '- **Money:** decimal strings (e.g. `"1250.00"`). **Idempotency:** `Idempotency-Key` header required on payment create, invoice generation, promotion execute, export create.',
);
lines.push(
  "- **Tenant scope:** derived only from the session (`school_id` never accepted from input); foreign IDs answer `404`.",
);
lines.push("");
lines.push(
  `OpenAPI ${spec.openapi} · ${Object.keys(spec.paths).length} paths.`,
);
lines.push("");
lines.push("## Endpoints");
lines.push("");
lines.push("| Method | Path | Tags | Summary | Request body |");
lines.push("|---|---|---|---|---|");

const rows = [];
for (const [path, item] of Object.entries(spec.paths)) {
  for (const method of methods) {
    const op = item[method];
    if (!op) continue;
    const tags = (op.tags ?? []).join(", ");
    const summary = (op.summary ?? op.operationId ?? "").replaceAll("|", "/");
    const bodySchema = op.requestBody === undefined ? "" : "yes";
    rows.push({
      sort: `${path} ${method}`,
      line: `| ${method.toUpperCase()} | \`${path}\` | ${tags} | ${summary} | ${bodySchema} |`,
    });
  }
}
rows.sort((a, b) => a.sort.localeCompare(b.sort));
lines.push(...rows.map((r) => r.line));
lines.push("");
lines.push("## Components");
lines.push("");
const schemas = Object.keys(spec.components?.schemas ?? {});
for (const name of schemas.sort()) {
  lines.push(`- \`${name}\``);
}
lines.push("");
lines.push("## Further reference");
lines.push("");
lines.push("- Full request/response JSON schemas: `docs/openapi.json`.");
lines.push(
  "- Auth/session/CSRF rules: `docs/SECURITY.md` and Business Spec §4.",
);
lines.push(
  "- Every route is guarded by Session → CSRF → Tenant → VerifiedEmail → Permission (TRD §3.3).",
);
lines.push("");

writeFileSync(resolve(root, "docs/API.md"), lines.join("\n"));
console.log(
  `Wrote docs/API.md (${rows.length} operations, ${schemas.length} components)`,
);
