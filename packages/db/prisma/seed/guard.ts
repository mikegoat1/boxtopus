import pg from "pg";

/** Databases this repo is allowed to wipe. Anything else is refused, whatever the host looks like. */
export const ALLOWED_DATABASES = ["boxtopus", "boxtopus_test"] as const;

/** Every seeded user has this email suffix. Real users never do. */
export const SEED_EMAIL_SUFFIX = "@boxtopus.test";

/**
 * Refuse destructive operations (the seed's TRUNCATE, `db:reset`) unless the target is clearly a local
 * development database. The check is about the DATA, not the host: a tunnel (`fly proxy`, `ssh -L`,
 * `cloud-sql-proxy`) makes a production database look like "localhost", so a host check is not enough.
 *
 * ALL of these must hold:
 *   1. NODE_ENV is not "production"
 *   2. ALLOW_DESTRUCTIVE_SEED=1 (set in .env for local use only, never on a host)
 *   3. the database name is in ALLOWED_DATABASES
 *   4. the users table is missing/empty, or every user's email ends with SEED_EMAIL_SUFFIX
 */
export async function assertSafeToWipe(connectionString: string): Promise<void> {
  const problems: string[] = [];

  if (process.env["NODE_ENV"] === "production") {
    problems.push('NODE_ENV is "production".');
  }
  if (process.env["ALLOW_DESTRUCTIVE_SEED"] !== "1") {
    problems.push("ALLOW_DESTRUCTIVE_SEED=1 is not set (it is only meant for your local .env).");
  }

  const dbName = decodeURIComponent(new URL(connectionString).pathname.replace(/^\//, ""));
  if (!(ALLOWED_DATABASES as readonly string[]).includes(dbName)) {
    problems.push(`database "${dbName}" is not in the allowlist [${ALLOWED_DATABASES.join(", ")}].`);
  }

  // Cheap checks failed: refuse now, without ever connecting to a database we are not sure about.
  if (problems.length > 0) {
    throw new Error(
      `Refusing to run a destructive operation:\n${problems.map((p) => `  - ${p}`).join("\n")}\n` +
        "Nothing was changed.",
    );
  }

  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const exists = await client.query<{ t: string | null }>("select to_regclass('public.users') as t");
    if (exists.rows[0]?.t) {
      const realUsers = await client.query<{ n: number }>(
        "select count(*)::int as n from users where email not like $1",
        [`%${SEED_EMAIL_SUFFIX}`],
      );
      const n = realUsers.rows[0]?.n ?? 0;
      if (n > 0) {
        problems.push(`${n} user(s) have an email that does not end in ${SEED_EMAIL_SUFFIX}, so this does not look like seed data.`);
      }
    }
  } finally {
    await client.end();
  }

  if (problems.length > 0) {
    throw new Error(
      `Refusing to run a destructive operation:\n${problems.map((p) => `  - ${p}`).join("\n")}\n` +
        "Nothing was changed.",
    );
  }
}
