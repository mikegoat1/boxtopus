import { createHmac } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { encryptSecret } from "../src/modules/woo/crypto.js";
import { processEvent } from "../src/modules/woo/process.js";
import { createWorld } from "./helpers/factories.js";
import { useTestApp } from "./helpers/app.js";
import { TEST_SECRETS_KEY } from "./test-env.js";
import { wooOrder } from "./fixtures/woo-order.js";

describe("processEvent: applying a stored Woo webhook to orders", () => {
  const ctx = useTestApp();
  let n = 0;

  async function stored(storeId: string, payload: unknown, topic = "order.updated") {
    const row = await ctx.db.webhookEvent.create({
      data: { source: "WOOCOMMERCE", externalId: `${storeId}:test-${++n}`, storeId, topic, payload: payload as never },
    });
    return row.id;
  }
  const event = (id: string) => ctx.db.webhookEvent.findUniqueOrThrow({ where: { id } });
  const ordersOf = (storeId: string) => ctx.db.order.findMany({ where: { storeId }, include: { items: true, customer: true } });

  it("creates the order, its items, and the customer, and marks the event PROCESSED", async () => {
    const { storeA } = await createWorld(ctx.db);
    const id = await stored(storeA.id, wooOrder());

    expect(await processEvent(ctx.db, id)).toMatchObject({ outcome: "processed" });

    const [order, ...rest] = await ordersOf(storeA.id);
    expect(rest).toHaveLength(0);
    expect(order).toMatchObject({
      externalId: "727",
      number: "727",
      status: "PROCESSING",
      currency: "USD",
      totalCents: 10325,
      billingName: "Ada Lovelace",
      billingEmail: "ada.lovelace@example.test",
    });
    expect(order?.items.map((i) => [i.externalId, i.name, i.quantity, i.storeId]).sort()).toEqual([
      ["11", "Widget", 2, storeA.id],
      ["12", "Gadget", 1, storeA.id],
    ]);
    expect(order?.customer).toMatchObject({ storeId: storeA.id, externalId: "42", email: "ada.lovelace@example.test" });
    expect(await event(id)).toMatchObject({ status: "PROCESSED", attempts: 0 });
    expect((await event(id)).processedAt).not.toBeNull();
  });

  it("applies an order pulled by a sync (topic order.synced) exactly like an update", async () => {
    const { storeA } = await createWorld(ctx.db);
    const id = await stored(storeA.id, wooOrder(), "order.synced");
    expect(await processEvent(ctx.db, id)).toMatchObject({ outcome: "processed" });
    expect((await ordersOf(storeA.id))[0]).toMatchObject({ externalId: "727", status: "PROCESSING" });
  });

  it("is idempotent: processing the same event again does nothing", async () => {
    const { storeA } = await createWorld(ctx.db);
    const id = await stored(storeA.id, wooOrder());
    await processEvent(ctx.db, id);
    expect(await processEvent(ctx.db, id)).toMatchObject({ outcome: "already" });
    expect(await ordersOf(storeA.id)).toHaveLength(1);
  });

  it("applies an update: changes status and totals, and removes line items that are gone", async () => {
    const { storeA } = await createWorld(ctx.db);
    await processEvent(ctx.db, await stored(storeA.id, wooOrder()));
    const update = wooOrder({
      status: "completed",
      date_modified_gmt: "2026-12-14T11:00:00",
      line_items: [{ id: 11, name: "Widget", sku: "W-1", quantity: 3, price: 20, subtotal: "60.00", total: "57.00" }, { id: 13, name: "New thing", sku: "N-1", quantity: 1, price: 5, subtotal: "5.00", total: "5.00" }],
    });
    await processEvent(ctx.db, await stored(storeA.id, update));

    const [order, ...rest] = await ordersOf(storeA.id);
    expect(rest).toHaveLength(0);
    expect(order?.status).toBe("COMPLETED");
    expect(order?.items.map((i) => [i.externalId, i.quantity]).sort()).toEqual([["11", 3], ["13", 1]]); // 12 removed, 13 added
  });

  it("stale guard: an older payload never overwrites a newer one, but an equal timestamp still applies", async () => {
    const { storeA } = await createWorld(ctx.db);
    await processEvent(ctx.db, await stored(storeA.id, wooOrder({ status: "completed", date_modified_gmt: "2026-12-14T12:00:00" })));

    const staleId = await stored(storeA.id, wooOrder({ status: "pending", date_modified_gmt: "2026-12-14T11:00:00" }));
    expect(await processEvent(ctx.db, staleId)).toMatchObject({ outcome: "skipped" });
    expect((await event(staleId)).status).toBe("SKIPPED");
    expect((await ordersOf(storeA.id))[0]?.status).toBe("COMPLETED");

    // Woo timestamps have one-second resolution, so two real updates can share a timestamp: >= not >.
    const sameId = await stored(storeA.id, wooOrder({ status: "refunded", date_modified_gmt: "2026-12-14T12:00:00" }));
    expect(await processEvent(ctx.db, sameId)).toMatchObject({ outcome: "processed" });
    expect((await ordersOf(storeA.id))[0]?.status).toBe("REFUNDED");
  });

  it("keeps stores apart: the same Woo order id in two stores is two orders, and an event only touches its own store", async () => {
    const { storeA, storeB } = await createWorld(ctx.db);
    await processEvent(ctx.db, await stored(storeA.id, wooOrder({ total: "50.00", discount_total: "0", shipping_total: "0", total_tax: "0" })));
    await processEvent(ctx.db, await stored(storeB.id, wooOrder({ status: "cancelled" })));
    expect((await ordersOf(storeA.id))[0]).toMatchObject({ status: "PROCESSING", totalCents: 5000 });
    expect((await ordersOf(storeB.id))[0]).toMatchObject({ status: "CANCELLED" });
    // customers are per store too
    expect(await ctx.db.customer.count()).toBe(2);
  });

  describe("customer matching", () => {
    it("reuses the customer by Woo id, then by email, and adopts the Woo id onto an email-only record", async () => {
      const { storeA } = await createWorld(ctx.db);
      await ctx.db.customer.create({ data: { storeId: storeA.id, email: "ada.lovelace@example.test", firstName: "Old", lastName: "Name" } }); // e.g. a guest we saw before
      await processEvent(ctx.db, await stored(storeA.id, wooOrder()));
      const afterFirst = await ctx.db.customer.findMany({ where: { storeId: storeA.id } });
      expect(afterFirst).toHaveLength(1); // matched by email, not duplicated
      expect(afterFirst[0]).toMatchObject({ externalId: "42", firstName: "Ada" }); // adopted the Woo id and refreshed the name

      await processEvent(ctx.db, await stored(storeA.id, wooOrder({ id: 800, number: "800" })));
      expect(await ctx.db.customer.count({ where: { storeId: storeA.id } })).toBe(1); // matched by Woo id
    });

    it("does not crash when a changed email already belongs to another customer", async () => {
      const { storeA } = await createWorld(ctx.db);
      await processEvent(ctx.db, await stored(storeA.id, wooOrder()));
      await ctx.db.customer.create({ data: { storeId: storeA.id, externalId: "99", email: "taken@example.test", firstName: "T", lastName: "T" } });
      const moved = wooOrder({ id: 801, number: "801", billing: { first_name: "Ada", last_name: "L", email: "taken@example.test", phone: "" } });
      expect(await processEvent(ctx.db, await stored(storeA.id, moved))).toMatchObject({ outcome: "processed" });
      expect(await ctx.db.customer.count({ where: { storeId: storeA.id } })).toBe(2); // no duplicate, no unique violation
    });

    it("links no customer to a guest order that has no email", async () => {
      const { storeA } = await createWorld(ctx.db);
      await processEvent(ctx.db, await stored(storeA.id, wooOrder({ customer_id: 0, billing: { first_name: "", last_name: "", email: "" } })));
      expect((await ordersOf(storeA.id))[0]?.customerId).toBeNull();
      expect(await ctx.db.customer.count()).toBe(0);
    });
  });

  it("skips draft orders and deletions without touching existing orders", async () => {
    const { storeA } = await createWorld(ctx.db);
    await processEvent(ctx.db, await stored(storeA.id, wooOrder()));
    const draft = await stored(storeA.id, wooOrder({ id: 900, number: "900", status: "checkout-draft" }));
    const deleted = await stored(storeA.id, { id: 727 }, "order.deleted");
    expect(await processEvent(ctx.db, draft)).toMatchObject({ outcome: "skipped" });
    expect(await processEvent(ctx.db, deleted)).toMatchObject({ outcome: "skipped" });
    expect(await ordersOf(storeA.id)).toHaveLength(1);
    expect((await event(draft)).status).toBe("SKIPPED");
  });

  describe("failure handling (the lost-event fix)", () => {
    it("rolls EVERYTHING back on a database error, marks the event FAILED, and never leaves it PROCESSING", async () => {
      const { storeA } = await createWorld(ctx.db);
      // Parses fine, but the total overflows the integer column: the customer is written first, then the order insert fails.
      const id = await stored(storeA.id, wooOrder({ total: "99999999999.99" }));
      expect(await processEvent(ctx.db, id)).toMatchObject({ outcome: "failed" });

      expect(await event(id)).toMatchObject({ status: "FAILED", attempts: 1 });
      expect((await event(id)).lastError).toBeTruthy();
      expect(await ctx.db.order.count()).toBe(0);
      expect(await ctx.db.customer.count()).toBe(0); // the customer written before the failure was rolled back too
    });

    it("fails a malformed payload cleanly with a readable error", async () => {
      const { storeA } = await createWorld(ctx.db);
      const id = await stored(storeA.id, { id: 1 });
      expect(await processEvent(ctx.db, id)).toMatchObject({ outcome: "failed" });
      expect((await event(id)).lastError).toMatch(/invalid woocommerce order/i);
    });

    it("can be replayed: a FAILED event processes on the next attempt and counts its attempts", async () => {
      const { storeA } = await createWorld(ctx.db);
      const id = await stored(storeA.id, wooOrder({ total: "99999999999.99" }));
      await processEvent(ctx.db, id);
      await ctx.db.webhookEvent.update({ where: { id }, data: { payload: wooOrder() as never } }); // the "fix"
      expect(await processEvent(ctx.db, id)).toMatchObject({ outcome: "processed" });
      expect(await event(id)).toMatchObject({ status: "PROCESSED", attempts: 1 });
      expect(await ordersOf(storeA.id)).toHaveLength(1);
    });

    it("does not wait on an event another worker is processing: it reports busy", async () => {
      const { storeA } = await createWorld(ctx.db);
      const id = await stored(storeA.id, wooOrder());
      let outcome: unknown;
      await ctx.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM webhook_events WHERE id = ${id}::uuid FOR UPDATE`; // another worker holds the row
        outcome = await processEvent(ctx.db, id);
      });
      expect(outcome).toMatchObject({ outcome: "busy" });
      expect((await event(id)).status).toBe("RECEIVED"); // untouched, so it can be retried
    });
  });
});

describe("webhook endpoint applies orders", () => {
  const ctx = useTestApp();
  const sign = (body: string, secret: string) => createHmac("sha256", secret).update(body).digest("base64");

  async function setup() {
    const { storeA } = await createWorld(ctx.db);
    await ctx.db.store.update({ where: { id: storeA.id }, data: { wooWebhookSecretEnc: encryptSecret("sec", TEST_SECRETS_KEY, `${storeA.id}:webhook`) } });
    return storeA;
  }
  const send = (storeId: string, body: string) =>
    request(ctx.app).post(`/webhooks/woocommerce/${storeId}`).set("Content-Type", "application/json").set("X-WC-Webhook-Topic", "order.created").set("X-WC-Webhook-Signature", sign(body, "sec")).send(body);

  it("creates the order from a signed delivery, and a duplicate delivery does not duplicate it", async () => {
    const store = await setup();
    const body = JSON.stringify(wooOrder());
    expect((await send(store.id, body)).status).toBe(200);
    expect((await send(store.id, body)).status).toBe(200);
    expect(await ctx.db.order.count({ where: { storeId: store.id } })).toBe(1);
    expect(await ctx.db.webhookEvent.count()).toBe(1);
    expect((await ctx.db.webhookEvent.findFirstOrThrow()).status).toBe("PROCESSED");
  });

  it("still answers 200 when processing fails (Woo disables a webhook after repeated failures) and keeps the event for replay", async () => {
    const store = await setup();
    const res = await send(store.id, JSON.stringify(wooOrder({ total: "99999999999.99" })));
    expect(res.status).toBe(200);
    expect(await ctx.db.order.count()).toBe(0);
    expect((await ctx.db.webhookEvent.findFirstOrThrow()).status).toBe("FAILED");
  });
});
