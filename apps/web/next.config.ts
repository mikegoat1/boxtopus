import type { NextConfig } from "next";
import { apiUrl } from "./src/lib/api-url";

const nextConfig: NextConfig = {
  // Dev convenience: the browser calls /api/* on the SAME origin as the web app and Next forwards it
  // to the Express API. Same-origin keeps Step 2's httpOnly auth cookie simple (no CORS, no SameSite=None).
  // Server-side only: the browser never sees API_URL, and web never holds DATABASE_URL.
  // API_URL / API_PORT come from the process env, else the repo-root .env (see src/lib/api-url.ts).
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl()}/:path*` }];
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
