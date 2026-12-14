import type { createPrismaClient } from "@boxtopus/db";
import { TEST_DB_NAME } from "../test-env.js";

export type TestDb = ReturnType<typeof createPrismaClient>;

/** Throws unless the connection is to the test database. The seatbelt for every destructive helper. */
export async function assertTestDatabase(db: TestDb): Promise<void> {
  const rows = await db.$queryRaw<{ name: string }[]>`select current_database() as name`;
  const name = rows[0]?.name;
  if (name !== TEST_DB_NAME) {
    throw new Error(`Refusing to touch database "${name}": tests may only use "${TEST_DB_NAME}".`);
  }
}

/** Empty every app table (not _prisma_migrations). Only ever runs against the test database. */
export async function truncateAll(db: TestDb): Promise<void> {
  await assertTestDatabase(db);
  await db.$executeRaw`TRUNCATE users, stores, store_members, customers, orders, order_items, subscriptions, webhook_events CASCADE`;
}
