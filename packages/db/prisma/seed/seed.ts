import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { createPrismaClient } from "../../src/client.js";
import { DEV_USER_PASSWORD } from "../../src/dev-credentials.js";
import { assertSafeToWipe } from "./guard.js";
import { BATCH_SIZE, buildStatic, initGenerator, orderBatches } from "./generate.js";
import { verify } from "./verify.js";

// Prisma 7 does not load .env on its own, and tsx runs this file directly, so load the root .env here too.
const here = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(here, "../../../../.env"), quiet: true });

function chunk<T>(rows: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

async function main(): Promise<void> {
  const url = process.env["DATABASE_URL"];
  if (!url) throw new Error("DATABASE_URL is not set (copy .env.example to .env).");

  // Safety first: this seed TRUNCATEs every table.
  await assertSafeToWipe(url);

  const prisma = createPrismaClient(url, { max: 5 });
  const started = Date.now();
  try {
    console.log("Truncating all tables...");
    await prisma.$executeRaw`TRUNCATE users, stores, store_members, customers, orders, order_items, subscriptions, webhook_events CASCADE`;

    initGenerator();
    const data = buildStatic();

    // Parents before children, so foreign keys are always satisfied.
    await prisma.user.createMany({ data: data.users });
    await prisma.store.createMany({ data: data.stores });
    await prisma.storeMember.createMany({ data: data.members });
    await prisma.subscription.createMany({ data: data.subscriptions });
    for (const rows of chunk(data.customers, BATCH_SIZE)) {
      await prisma.customer.createMany({ data: rows });
    }
    console.log(`Inserted ${data.users.length} users, ${data.stores.length} stores, ${data.customers.length} customers.`);

    // Orders and their items go in together, so a crash never leaves orders without items.
    let orders = 0;
    let batches = 0;
    for (const batch of orderBatches(data.contexts)) {
      await prisma.$transaction([
        prisma.order.createMany({ data: batch.orders }),
        prisma.orderItem.createMany({ data: batch.items }),
      ]);
      orders += batch.orders.length;
      batches += 1;
      if (batches % 10 === 0) console.log(`  orders ${orders}/50000`);
    }

    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`Seeded ${orders} orders in ${seconds}s.`);

    const ok = await verify(prisma);
    if (!ok) process.exitCode = 1;

    console.log(`\nLocal dev logins (password for all: ${DEV_USER_PASSWORD}):`);
    for (const u of data.users) console.log(`  ${u.email}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
