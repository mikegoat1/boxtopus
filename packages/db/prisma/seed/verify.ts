import type { PrismaClient } from "../../src/generated/prisma/client.js";

interface Check {
  name: string;
  expected: number;
  actual: number;
}

async function n(query: Promise<{ n: number }[]>): Promise<number> {
  const rows = await query;
  return rows[0]?.n ?? -1;
}

/** Runs every invariant, prints PASS/FAIL, prints the variable stats, and returns true only if all pass. */
export async function verify(prisma: PrismaClient): Promise<boolean> {
  const checks: Check[] = [];
  const add = (name: string, expected: number, actual: number) => checks.push({ name, expected, actual });

  // Exact counts
  add("users", 5, await n(prisma.$queryRaw`select count(*)::int as n from users`));
  add("stores", 3, await n(prisma.$queryRaw`select count(*)::int as n from stores`));
  add("store_members", 6, await n(prisma.$queryRaw`select count(*)::int as n from store_members`));
  add("store_members with role OWNER", 3, await n(prisma.$queryRaw`select count(*)::int as n from store_members where role = 'OWNER'`));
  add("subscriptions", 2, await n(prisma.$queryRaw`select count(*)::int as n from subscriptions`));
  add("webhook_events", 0, await n(prisma.$queryRaw`select count(*)::int as n from webhook_events`));
  add("customers", 10_000, await n(prisma.$queryRaw`select count(*)::int as n from customers`));
  add("orders", 50_000, await n(prisma.$queryRaw`select count(*)::int as n from orders`));

  // Per-store split
  const perStore = await prisma.$queryRaw<{ name: string; customers: number; orders: number }[]>`
    select s.name,
           (select count(*)::int from customers c where c.store_id = s.id) as customers,
           (select count(*)::int from orders o where o.store_id = s.id) as orders
    from stores s order by s.name`;
  const expectedSplit: Record<string, { customers: number; orders: number }> = {
    "Tidepool Tees": { customers: 5_000, orders: 25_000 },
    "Inkwell Supply": { customers: 3_000, orders: 15_000 },
    "Coral Kitchen": { customers: 2_000, orders: 10_000 },
  };
  for (const [name, want] of Object.entries(expectedSplit)) {
    const got = perStore.find((r) => r.name === name);
    add(`${name}: customers`, want.customers, got?.customers ?? -1);
    add(`${name}: orders`, want.orders, got?.orders ?? -1);
  }

  // Structural invariants (all must be 0)
  add("orders with no items", 0, await n(prisma.$queryRaw`
    select count(*)::int as n from orders o where not exists (select 1 from order_items i where i.order_id = o.id)`));
  add("orders with more than 5 items", 0, await n(prisma.$queryRaw`
    select count(*)::int as n from (select order_id from order_items group by order_id having count(*) > 5) x`));
  add("orders where total != subtotal - discount + shipping + tax", 0, await n(prisma.$queryRaw`
    select count(*)::int as n from orders where total_cents <> subtotal_cents - discount_cents + shipping_cents + tax_cents`));
  add("orders where subtotal != sum(item totals)", 0, await n(prisma.$queryRaw`
    select count(*)::int as n from orders o
    where o.subtotal_cents <> (select coalesce(sum(i.total_cents), 0) from order_items i where i.order_id = o.id)`));
  add("items where total != quantity * unit price", 0, await n(prisma.$queryRaw`
    select count(*)::int as n from order_items where total_cents <> quantity * unit_price_cents`));
  add("items whose store differs from their order's store", 0, await n(prisma.$queryRaw`
    select count(*)::int as n from order_items i join orders o on o.id = i.order_id where i.store_id <> o.store_id`));
  add("orders linked to another store's customer", 0, await n(prisma.$queryRaw`
    select count(*)::int as n from orders o join customers c on c.id = o.customer_id where c.store_id <> o.store_id`));
  add("stores whose owner has no OWNER membership", 0, await n(prisma.$queryRaw`
    select count(*)::int as n from stores s
    where not exists (select 1 from store_members m where m.store_id = s.id and m.user_id = s.owner_id and m.role = 'OWNER')`));
  add("seeded users without a password hash (they could not log in)", 0, await n(prisma.$queryRaw`
    select count(*)::int as n from users where password_hash is null`));
  add("emails that are not lowercase (users + customers)", 0, await n(prisma.$queryRaw`
    select ((select count(*) from users where email <> lower(email)) +
            (select count(*) from customers where email <> lower(email)))::int as n`));

  let failed = 0;
  console.log("\nVerification:");
  for (const c of checks) {
    const ok = c.expected === c.actual;
    if (!ok) failed++;
    console.log(`  ${ok ? "PASS" : "FAIL"}  ${c.name}: ${c.actual}${ok ? "" : ` (expected ${c.expected})`}`);
  }

  // Reported (variable, but recorded)
  const items = await n(prisma.$queryRaw`select count(*)::int as n from order_items`);
  const histogram = await prisma.$queryRaw<{ status: string; n: number }[]>`
    select status::text as status, count(*)::int as n from orders group by status order by n desc`;
  const range = await prisma.$queryRaw<{ min: Date; max: Date }[]>`select min(placed_at) as min, max(placed_at) as max from orders`;
  const repeat = await n(prisma.$queryRaw`
    select count(*)::int as n from (select customer_id from orders where customer_id is not null group by customer_id having count(*) >= 2) x`);
  const noCustomer = await n(prisma.$queryRaw`select count(*)::int as n from orders where customer_id is null`);
  const fingerprint = await prisma.$queryRaw<{ h: string }[]>`
    select md5(string_agg(id::text || ':' || total_cents::text, ',' order by id)) as h from orders`;

  console.log("\nReported (variable, record these):");
  console.log(`  order_items total: ${items}`);
  console.log(`  status histogram: ${histogram.map((r) => `${r.status}=${r.n}`).join(", ")}`);
  console.log(`  placed_at range: ${range[0]?.min.toISOString()} .. ${range[0]?.max.toISOString()}`);
  console.log(`  customers with 2+ orders: ${repeat}`);
  console.log(`  orders with NULL customer: ${noCustomer}`);
  console.log(`  FINGERPRINT (md5 of id:total, ordered by id): ${fingerprint[0]?.h}`);

  console.log(failed === 0 ? "\nAll invariants PASS." : `\n${failed} invariant(s) FAILED.`);
  return failed === 0;
}
