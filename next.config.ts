import type { NextConfig } from "next";

// cacheComponents is deliberately off: every screen here is per-user and
// request-time (session cookie, live job state), so there is nothing useful to
// prerender, and disabling a user must take effect on the next request, which
// a cached session lookup would delay. See AGENTS.md decision log.
const nextConfig: NextConfig = {
  // Native modules must not be bundled by Turbopack.
  serverExternalPackages: ["sharp", "pdfkit"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
