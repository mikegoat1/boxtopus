import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Dev convenience: the browser calls /api/* on the SAME origin as the web app and Next forwards it
  // to the Express API. Same-origin keeps Step 2's httpOnly auth cookie simple (no CORS, no SameSite=None).
  // Server-side only: the browser never sees API_URL, and web never holds DATABASE_URL.
  async rewrites() {
    const apiUrl = process.env.API_URL ?? "http://localhost:4000";
    return [{ source: "/api/:path*", destination: `${apiUrl}/:path*` }];
  },
  // `next dev` otherwise writes AGENTS.md (AI-agent instructions) into the project on every run.
  agentRules: false,
  experimental: { agentUpgrade: false },
  cacheComponents: true,
  partialPrefetching: true,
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
