import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

process.env.NEXT_TELEMETRY_DISABLED ??= "1";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const here = dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  transpilePackages: ["@sms/contracts"],
  // P15-06: self-contained runtime output for the production Docker image.
  output: "standalone",
  outputFileTracingRoot: resolve(here, ".."),
};

export default withNextIntl(nextConfig);
