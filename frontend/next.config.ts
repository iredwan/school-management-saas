import type { NextConfig } from "next";

process.env.NEXT_TELEMETRY_DISABLED ??= "1";

const nextConfig: NextConfig = {
  transpilePackages: ["@sms/contracts"],
};

export default nextConfig;
