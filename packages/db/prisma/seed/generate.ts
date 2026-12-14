import { faker } from "@faker-js/faker";
import { DEV_USER_PASSWORD_HASH } from "../../src/dev-credentials.js";
import { OrderStatus, Role } from "../../src/generated/prisma/client.js";
import type { Prisma } from "../../src/generated/prisma/client.js";

/**
 * Deterministic data generators. Rules that keep the output identical on every run:
 *   - one fixed faker seed + one fixed reference date (relative-date methods, incl. uuid v7, depend on "today")
 *   - everything is generated sequentially, in one fixed order, never inside Promise.all
 *   - ids are generated client-side (createMany does not return ids, and Prisma's own uuid(7) is not seeded)
 *   - emails are lowercased (the database has CHECK (email = lower(email)))
 */
export const SEED = 42;
export const REF_DATE = "2026-12-01T00:00:00.000Z";
export const BATCH_SIZE = 1_000;
export const TEST_EMAIL_SUFFIX = "@boxtopus.test";

const REF_MS = Date.parse(REF_DATE);
const DAY_MS = 86_400_000;
const ID_BASE_MS = Date.parse("2026-01-01T00:00:00.000Z");

let idCounter = 0;

/** Call once, before generating anything. Resets the seed and the id counter. */
export function initGenerator(): void {
  faker.seed(SEED);
  faker.setDefaultRefDate(REF_DATE);
  idCounter = 0;
}

/** UUIDv7 with a fixed, per-call incremented reference time: deterministic and time-ordered. */
function nextId(): string {
  idCounter += 1;
  return faker.string.uuid({ version: 7, refDate: new Date(ID_BASE_MS + idCounter) });
}

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`seed bug: missing ${what}`);
  return value;
}

function slug(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9._-]/g, "");
}

interface Product {
  sku: string;
  name: string;
  priceCents: number;
}

interface CustomerRow {
  id: string;
  name: string;
  email: string;
}

export interface StoreContext {
  key: string;
  id: string;
  name: string;
  orderCount: number;
  customers: CustomerRow[];
  catalog: Product[];
  nextExternalId: number;
  nextItemExternalId: number;
}

export interface StaticData {
  users: Prisma.UserCreateManyInput[];
  stores: Prisma.StoreCreateManyInput[];
  members: Prisma.StoreMemberCreateManyInput[];
  subscriptions: Prisma.SubscriptionCreateManyInput[];
  customers: Prisma.CustomerCreateManyInput[];
  contexts: StoreContext[];
}

export interface OrderBatch {
  storeKey: string;
  orders: Prisma.OrderCreateManyInput[];
  items: Prisma.OrderItemCreateManyInput[];
}

const USER_DEFS = [
  { key: "owner1", email: `owner1${TEST_EMAIL_SUFFIX}`, name: "Olivia Owner", stripe: "cus_seed_owner1" },
  { key: "owner2", email: `owner2${TEST_EMAIL_SUFFIX}`, name: "Omar Owner", stripe: "cus_seed_owner2" },
  { key: "staffA", email: `staff.a${TEST_EMAIL_SUFFIX}`, name: "Sam Staff", stripe: null },
  { key: "staffB", email: `staff.b${TEST_EMAIL_SUFFIX}`, name: "Bea Staff", stripe: null },
  { key: "staffC", email: `staff.c${TEST_EMAIL_SUFFIX}`, name: "Cal Staff", stripe: null },
] as const;

const STORE_DEFS = [
  { key: "A", name: "Tidepool Tees", owner: "owner1", staff: "staffA", customers: 5_000, orders: 25_000, tz: "America/Los_Angeles", skuPrefix: "TT" },
  { key: "B", name: "Inkwell Supply", owner: "owner1", staff: "staffB", customers: 3_000, orders: 15_000, tz: "America/New_York", skuPrefix: "IW" },
  { key: "C", name: "Coral Kitchen", owner: "owner2", staff: "staffC", customers: 2_000, orders: 10_000, tz: "America/Chicago", skuPrefix: "CK" },
] as const;

/** Users, stores, memberships, subscriptions, customers and per-store catalogs. Fixed generation order. */
export function buildStatic(): StaticData {
  const userIds = new Map<string, string>();
  const users: Prisma.UserCreateManyInput[] = USER_DEFS.map((u) => {
    const id = nextId();
    userIds.set(u.key, id);
    return { id, email: u.email, name: u.name, passwordHash: DEV_USER_PASSWORD_HASH, stripeCustomerId: u.stripe };
  });

  const stores: Prisma.StoreCreateManyInput[] = [];
  const members: Prisma.StoreMemberCreateManyInput[] = [];
  const contexts: StoreContext[] = [];

  for (const s of STORE_DEFS) {
    const storeId = nextId();
    stores.push({
      id: storeId,
      ownerId: must(userIds.get(s.owner), `user ${s.owner}`),
      name: s.name,
      currency: "USD",
      timezone: s.tz,
      externalUrl: `https://${slug(s.name.replace(/\s+/g, "-"))}.example.test`,
    });
    members.push(
      { id: nextId(), storeId, userId: must(userIds.get(s.owner), `user ${s.owner}`), role: Role.OWNER },
      { id: nextId(), storeId, userId: must(userIds.get(s.staff), `user ${s.staff}`), role: Role.STAFF },
    );
    contexts.push({
      key: s.key,
      id: storeId,
      name: s.name,
      orderCount: s.orders,
      customers: [],
      catalog: [],
      nextExternalId: 1001,
      nextItemExternalId: 1,
    });
  }

  const subscriptions: Prisma.SubscriptionCreateManyInput[] = [
    {
      id: nextId(),
      userId: must(userIds.get("owner1"), "user owner1"),
      stripeSubscriptionId: "sub_seed_owner1",
      stripePriceId: "price_seed_monthly",
      stripeStatus: "active",
      currentPeriodEnd: new Date(REF_MS + 30 * DAY_MS),
    },
    {
      id: nextId(),
      userId: must(userIds.get("owner2"), "user owner2"),
      stripeSubscriptionId: "sub_seed_owner2",
      stripePriceId: "price_seed_monthly",
      stripeStatus: "trialing",
      currentPeriodEnd: new Date(REF_MS + 14 * DAY_MS),
    },
  ];

  const customers: Prisma.CustomerCreateManyInput[] = [];
  STORE_DEFS.forEach((def, storeIdx) => {
    const ctx = must(contexts[storeIdx], `context ${def.key}`);
    let externalSeq = 2_001;
    for (let i = 0; i < def.customers; i++) {
      const firstName = faker.person.firstName();
      const lastName = faker.person.lastName();
      // The index makes the email unique per store, so collisions are impossible.
      const email = `${slug(faker.internet.username({ firstName, lastName }))}.${i + 1}@example.test`;
      const id = nextId();
      const registered = faker.number.float({ min: 0, max: 1 }) < 0.8; // ~20% are guest checkouts
      customers.push({
        id,
        storeId: ctx.id,
        externalId: registered ? String(externalSeq++) : null,
        email,
        firstName,
        lastName,
        phone: faker.phone.number(),
      });
      ctx.customers.push({ id, name: `${firstName} ${lastName}`, email });
    }

    for (let p = 0; p < 150; p++) {
      ctx.catalog.push({
        sku: `${def.skuPrefix}-${String(p + 1).padStart(4, "0")}`,
        name: faker.commerce.productName(),
        priceCents: faker.number.int({ min: 500, max: 15_000 }),
      });
    }
  });

  return { users, stores, members, subscriptions, customers, contexts };
}

function statusFor(ageDays: number): OrderStatus {
  if (ageDays < 3) {
    return faker.helpers.weightedArrayElement([
      { weight: 30, value: OrderStatus.PENDING },
      { weight: 50, value: OrderStatus.PROCESSING },
      { weight: 10, value: OrderStatus.ON_HOLD },
      { weight: 5, value: OrderStatus.FAILED },
      { weight: 5, value: OrderStatus.CANCELLED },
    ]);
  }
  if (ageDays < 14) {
    return faker.helpers.weightedArrayElement([
      { weight: 20, value: OrderStatus.PROCESSING },
      { weight: 50, value: OrderStatus.SHIPPED },
      { weight: 20, value: OrderStatus.COMPLETED },
      { weight: 5, value: OrderStatus.ON_HOLD },
      { weight: 5, value: OrderStatus.CANCELLED },
    ]);
  }
  return faker.helpers.weightedArrayElement([
    { weight: 82, value: OrderStatus.COMPLETED },
    { weight: 7, value: OrderStatus.CANCELLED },
    { weight: 6, value: OrderStatus.REFUNDED },
    { weight: 3, value: OrderStatus.FAILED },
    { weight: 2, value: OrderStatus.SHIPPED },
  ]);
}

function buildOrder(ctx: StoreContext): { order: Prisma.OrderCreateManyInput; items: Prisma.OrderItemCreateManyInput[] } {
  const orderId = nextId();
  const externalId = String(ctx.nextExternalId++);

  // Spread over the 365 days before the fixed reference date.
  const placedMs = REF_MS - faker.number.int({ min: 0, max: 365 * DAY_MS - 1 });
  const ageDays = (REF_MS - placedMs) / DAY_MS;
  const status = statusFor(ageDays);

  const lineCount = faker.helpers.weightedArrayElement([
    { weight: 40, value: 1 },
    { weight: 30, value: 2 },
    { weight: 15, value: 3 },
    { weight: 10, value: 4 },
    { weight: 5, value: 5 },
  ]);

  const items: Prisma.OrderItemCreateManyInput[] = [];
  let subtotal = 0;
  for (let i = 0; i < lineCount; i++) {
    const product = faker.helpers.arrayElement(ctx.catalog);
    const quantity = faker.number.int({ min: 1, max: 3 });
    const totalCents = quantity * product.priceCents;
    subtotal += totalCents;
    items.push({
      id: nextId(),
      storeId: ctx.id,
      orderId,
      externalId: String(ctx.nextItemExternalId++),
      sku: product.sku,
      name: product.name,
      quantity,
      unitPriceCents: product.priceCents,
      totalCents,
    });
  }

  // Integer math only.
  const discount = faker.number.float({ min: 0, max: 1 }) < 0.15 ? Math.round(subtotal * 0.1) : 0;
  const shipping = subtotal >= 7_500 ? 0 : 599;
  const tax = Math.round(0.08 * (subtotal - discount));
  const total = subtotal - discount + shipping + tax;

  // ~3% are admin/POS orders: no customer, no email, a name only.
  const noCustomer = faker.number.float({ min: 0, max: 1 }) < 0.03;
  let customerId: string | null = null;
  let billingName: string;
  let billingEmail: string | null = null;
  if (noCustomer) {
    billingName = faker.person.fullName();
  } else {
    // Skewed pick (r squared) so a minority of customers place most orders.
    const r = faker.number.float({ min: 0, max: 1 });
    const idx = Math.min(ctx.customers.length - 1, Math.floor(ctx.customers.length * r * r));
    const customer = must(ctx.customers[idx], "customer");
    customerId = customer.id;
    billingName = customer.name;
    billingEmail = customer.email;
  }

  const placedAt = new Date(placedMs);
  const shipped = status === OrderStatus.SHIPPED || status === OrderStatus.COMPLETED;
  const shippedMs = shipped
    ? Math.min(REF_MS, placedMs + faker.number.int({ min: 1, max: 4 }) * DAY_MS)
    : null;
  const shippedAt = shippedMs === null ? null : new Date(shippedMs);

  const order: Prisma.OrderCreateManyInput = {
    id: orderId,
    storeId: ctx.id,
    customerId,
    externalId,
    number: externalId,
    status,
    externalStatus: `wc-${status.toLowerCase().replace(/_/g, "-")}`,
    currency: "USD",
    subtotalCents: subtotal,
    discountCents: discount,
    shippingCents: shipping,
    taxCents: tax,
    totalCents: total,
    billingName,
    billingEmail,
    shippingAddress: {
      name: billingName,
      line1: faker.location.streetAddress(),
      city: faker.location.city(),
      state: faker.location.state({ abbreviated: true }),
      postcode: faker.location.zipCode(),
      country: "US",
    },
    placedAt,
    externalUpdatedAt: shippedAt ?? placedAt,
    shippedAt,
    // Historical orders count as already notified, so Step 6 never texts 40k people.
    shippingNotifiedAt: shippedAt,
  };

  return { order, items };
}

/** Yields batches of BATCH_SIZE orders (plus their items), one store after another, in a fixed order. */
export function* orderBatches(contexts: StoreContext[]): Generator<OrderBatch> {
  for (const ctx of contexts) {
    let produced = 0;
    while (produced < ctx.orderCount) {
      const n = Math.min(BATCH_SIZE, ctx.orderCount - produced);
      const orders: Prisma.OrderCreateManyInput[] = [];
      const items: Prisma.OrderItemCreateManyInput[] = [];
      for (let i = 0; i < n; i++) {
        const built = buildOrder(ctx);
        orders.push(built.order);
        items.push(...built.items);
      }
      produced += n;
      yield { storeKey: ctx.key, orders, items };
    }
  }
}
