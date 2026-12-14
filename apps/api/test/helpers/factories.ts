import { OrderStatus, Role } from "@boxtopus/db";
import { hashPassword } from "../../src/modules/auth/password.js";
import type { TestDb } from "./db.js";

export interface TestUser {
  id: string;
  email: string;
  name: string;
  /** Plain password, or null when the user has none (seeded or invited users). */
  password: string | null;
}

export async function createUser(
  db: TestDb,
  input: { email: string; name: string; password?: string | null; passwordHash?: string | null },
): Promise<TestUser> {
  const password = input.password === undefined ? "correct-horse-battery-1" : input.password;
  const passwordHash =
    input.passwordHash !== undefined ? input.passwordHash : password === null ? null : await hashPassword(password);
  const row = await db.user.create({ data: { email: input.email, name: input.name, passwordHash } });
  return { id: row.id, email: row.email, name: input.name, password };
}

/** Creates a store AND its OWNER membership, mirroring the real invariant (owner_id has an OWNER row). */
export async function createStore(
  db: TestDb,
  ownerId: string,
  name: string,
  options: { timezone?: string; currency?: string } = {},
): Promise<{ id: string; name: string }> {
  const store = await db.store.create({ data: { ownerId, name, ...options } });
  await db.storeMember.create({ data: { storeId: store.id, userId: ownerId, role: Role.OWNER } });
  return { id: store.id, name };
}

export async function addMember(db: TestDb, storeId: string, userId: string, role: Role): Promise<void> {
  await db.storeMember.create({ data: { storeId, userId, role } });
}

/**
 * The standard cast for tenancy tests:
 *   alice  OWNER of Store A      bob   STAFF of Store A
 *   carol  OWNER of Store B      dave  member of nothing
 *   erin   no password at all (seeded/invited style)
 */
export async function createWorld(db: TestDb) {
  const alice = await createUser(db, { email: "alice@example.test", name: "Alice Owner", password: "alice-password-1" });
  const bob = await createUser(db, { email: "bob@example.test", name: "Bob Staff", password: "bob-password-1234" });
  const carol = await createUser(db, { email: "carol@example.test", name: "Carol Owner", password: "carol-password-12" });
  const dave = await createUser(db, { email: "dave@example.test", name: "Dave Nobody", password: "dave-password-123" });
  const erin = await createUser(db, { email: "erin@example.test", name: "Erin NoPassword", password: null });

  const storeA = await createStore(db, alice.id, "Alpha Shop");
  const storeB = await createStore(db, carol.id, "Bravo Shop");
  await addMember(db, storeA.id, bob.id, Role.STAFF);

  return { alice, bob, carol, dave, erin, storeA, storeB };
}

export interface OrderSpec {
  number?: string;
  status?: OrderStatus;
  placedAt?: Date;
  billingName?: string | null;
  billingEmail?: string | null;
  totalCents?: number;
  currency?: string;
}

/**
 * Insert orders for a store in bulk. Anything not given gets a sensible default; `number` defaults to an
 * increasing sequence starting at 1001 (per call), and externalId always equals number.
 */
export async function createOrders(db: TestDb, storeId: string, specs: OrderSpec[], startNumber = 1001): Promise<void> {
  await db.order.createMany({
    data: specs.map((spec, i) => {
      const number = spec.number ?? String(startNumber + i);
      const totalCents = spec.totalCents ?? 1000 + i;
      return {
        storeId,
        externalId: number,
        number,
        status: spec.status ?? OrderStatus.PROCESSING,
        currency: spec.currency ?? "USD",
        subtotalCents: totalCents,
        totalCents,
        billingName: spec.billingName === undefined ? `Customer ${number}` : spec.billingName,
        billingEmail: spec.billingEmail === undefined ? `customer${number}@example.test` : spec.billingEmail,
        placedAt: spec.placedAt ?? new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + i * 60_000),
      };
    }),
  });
}

export async function addItems(
  db: TestDb,
  storeId: string,
  orderId: string,
  items: Array<{ sku: string; name: string; quantity: number; unitPriceCents: number }>,
): Promise<void> {
  // One at a time, so createdAt reflects the insertion order (the API returns items in that order).
  for (const [i, item] of items.entries()) {
    await db.orderItem.create({
      data: { storeId, orderId, externalId: String(i + 1), ...item, totalCents: item.quantity * item.unitPriceCents },
    });
  }
}
