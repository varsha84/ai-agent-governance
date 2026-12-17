import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Keep links shared before a tab was renamed or merged working.
  async redirects() {
    return [
      { source: "/vulnerabilities", destination: "/compliance-check", permanent: true },
      { source: "/security-issues", destination: "/compliance-check", permanent: true },
      // ADR 0032, 0043: Testing and Risk levels are sections of the Frameworks page now.
      { source: "/testing", destination: "/policies#testing", permanent: false },
      { source: "/risk-levels", destination: "/policies#controls", permanent: false },
    ];
  },
  // The policy engine is shipped as TypeScript source from the workspace.
  transpilePackages: ["@trappetarn/controls"],
  // GET /connect.md reads prompts/connect.md at request time; ship it with that function.
  outputFileTracingIncludes: {
    "/connect.md": ["./prompts/**/*"],
  },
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
