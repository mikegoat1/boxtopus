import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// Prisma 7 does not load .env on its own. Resolve the root .env relative to THIS file
// (not process.cwd()), so the CLI works no matter where it is run from.
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../.env"), quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed/seed.ts",
  },
  datasource: {
    // process.env (not the env() helper) so `prisma generate` still works when DATABASE_URL is unset (e.g. CI).
    url: process.env["DATABASE_URL"],
  },
});
