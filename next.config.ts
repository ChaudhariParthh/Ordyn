import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  logging: { incomingRequests: false },
  outputFileTracingExcludes: { "/*": ["./.env*"] },
  serverExternalPackages: ["nodemailer"],
};

export default nextConfig;
