import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { assertSafeToWipe } from "./guard.js";

// Pre-step for `pnpm db:reset`: run the guard BEFORE anything destructive happens.
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../../.env"), quiet: true });

const url = process.env["DATABASE_URL"];
if (!url) {
  console.error("DATABASE_URL is not set (copy .env.example to .env).");
  process.exit(1);
}

try {
  await assertSafeToWipe(url);
  console.log("guard: OK, this looks like a local dev database.");
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
