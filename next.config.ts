import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      // Next.js ignores app-router folders whose names start with a dot, so
      // `.well-known` routes are served through a rewrite instead.
      {
        source: "/.well-known/agentic-commerce.json",
        destination: "/api/discovery",
      },
      {
        source: "/.well-known/jwks.json",
        destination: "/api/jwks",
      },
    ];
  },
};

export default nextConfig;
