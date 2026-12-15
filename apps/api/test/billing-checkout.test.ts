import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createWorld } from "./helpers/factories.js";
import { useTestApp, TEST_ORIGIN } from "./helpers/app.js";
import { fakeStripeGateway, TEST_PRICE_ID, TEST_RETURN_BASE_URL, testBilling } from "./helpers/fake-stripe.js";
import { loginAgent } from "./helpers/session.js";

interface CustomerCall { input: { userId: string; email: string; name: string | null }; key: string }
interface CheckoutCall { customerId: string; userId: string; priceId: string; successUrl: string; cancelUrl: string }
interface PortalCall { customerId: string; returnUrl: string }

describe("billing: checkout and customer portal", () => {
  const customerCalls: CustomerCall[] = [];
  const checkoutCalls: CheckoutCall[] = [];
  const portalCalls: PortalCall[] = [];
  /** Tests replace these to simulate Stripe failing, or to look at the database mid-call. */
  let onCreateCustomer = async (): Promise<{ id: string }> => ({ id: "cus_new_1" });
  let onCreateCheckout = async (): Promise<{ url: string }> => ({ url: "https://checkout.stripe.test/c/pay_1" });
  let onCreatePortal = async (): Promise<{ url: string }> => ({ url: "https://billing.stripe.test/p/session_1" });

  const logs: string[] = [];
  const ctx = useTestApp({
    logs,
    billing: testBilling(
      fakeStripeGateway(async () => ({}), {
        createCustomer: async (input, key) => {
          customerCalls.push({ input, key });
          return onCreateCustomer();
        },
        createCheckoutSession: async (input) => {
          checkoutCalls.push(input);
          return onCreateCheckout();
        },
        createPortalSession: async (input) => {
          portalCalls.push(input);
          return onCreatePortal();
        },
      }),
    ),
  });

  beforeEach(() => {
    customerCalls.length = 0;
    checkoutCalls.length = 0;
    portalCalls.length = 0;
    logs.length = 0;
    onCreateCustomer = async () => ({ id: "cus_new_1" });
    onCreateCheckout = async () => ({ url: "https://checkout.stripe.test/c/pay_1" });
    onCreatePortal = async () => ({ url: "https://billing.stripe.test/p/session_1" });
  });

  const world = async () => createWorld(ctx.db);
  const post = (agent: Awaited<ReturnType<typeof loginAgent>>, path: string, body: object = {}) => agent.post(path).set("Origin", TEST_ORIGIN).send(body);
  const stripeCalls = () => customerCalls.length + checkoutCalls.length + portalCalls.length;

  describe("who may call it", () => {
    it("needs a session", async () => {
      await world();
      for (const path of ["/billing/checkout", "/billing/portal"]) {
        expect((await request(ctx.app).post(path).set("Origin", TEST_ORIGIN).send({})).status, path).toBe(401);
      }
      expect(stripeCalls()).toBe(0);
    });

    it("is for store owners only: staff and users with no store get 403 and nothing reaches Stripe", async () => {
      const { bob, dave } = await world();
      for (const user of [bob, dave]) {
        const agent = await loginAgent(ctx.app, user);
        for (const path of ["/billing/checkout", "/billing/portal"]) {
          const res = await post(agent, path);
          expect(res.status, `${user.email} ${path}`).toBe(403);
        }
      }
      expect(stripeCalls()).toBe(0);
    });

    it("blocks cross-site browser writes (the global Origin check applies)", async () => {
      const { alice } = await world();
      const agent = await loginAgent(ctx.app, alice);
      const res = await agent.post("/billing/checkout").set("Origin", "https://evil.example").send({});
      expect(res.status).toBe(403);
      expect(stripeCalls()).toBe(0);
    });
  });

  describe("POST /billing/checkout", () => {
    it("creates the Stripe customer, saves it, then returns the hosted checkout address", async () => {
      const { alice } = await world();
      const agent = await loginAgent(ctx.app, alice);

      const res = await post(agent, "/billing/checkout");

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ url: "https://checkout.stripe.test/c/pay_1" });
      expect(customerCalls).toHaveLength(1);
      expect(customerCalls[0]?.input).toEqual({ userId: alice.id, email: alice.email, name: alice.name });
      expect((await ctx.db.user.findUniqueOrThrow({ where: { id: alice.id } })).stripeCustomerId).toBe("cus_new_1");
      expect(checkoutCalls).toEqual([
        {
          customerId: "cus_new_1",
          userId: alice.id,
          priceId: TEST_PRICE_ID,
          successUrl: `${TEST_RETURN_BASE_URL}/billing?checkout=success`,
          cancelUrl: `${TEST_RETURN_BASE_URL}/billing?checkout=cancelled`,
        },
      ]);
    });

    it("derives the customer idempotency key from the user id only, never from personal details", async () => {
      const { alice } = await world();
      await post(await loginAgent(ctx.app, alice), "/billing/checkout");
      const key = customerCalls[0]?.key ?? "";
      expect(key).toBe(`boxtopus-customer-${alice.id}`);
      expect(key).not.toContain(alice.email);
      expect(key).not.toContain("Alice");
    });

    it("saves the customer BEFORE asking Stripe for the checkout page, so an early subscription event can find its owner", async () => {
      const { alice } = await world();
      let storedWhenCheckoutWasCreated: string | null | undefined;
      onCreateCheckout = async () => {
        storedWhenCheckoutWasCreated = (await ctx.db.user.findUniqueOrThrow({ where: { id: alice.id } })).stripeCustomerId;
        return { url: "https://checkout.stripe.test/c/pay_1" };
      };
      await post(await loginAgent(ctx.app, alice), "/billing/checkout");
      expect(storedWhenCheckoutWasCreated).toBe("cus_new_1");
    });

    it("reuses a saved customer instead of creating another", async () => {
      const { alice } = await world();
      await ctx.db.user.update({ where: { id: alice.id }, data: { stripeCustomerId: "cus_existing" } });
      const res = await post(await loginAgent(ctx.app, alice), "/billing/checkout");
      expect(res.status).toBe(200);
      expect(customerCalls).toHaveLength(0);
      expect(checkoutCalls[0]?.customerId).toBe("cus_existing");
    });

    it("keeps the saved customer when Stripe then fails, and the retry reuses it", async () => {
      const { alice } = await world();
      const agent = await loginAgent(ctx.app, alice);
      onCreateCheckout = async () => {
        throw new Error("Stripe is down: secret detail sk_test_do_not_leak");
      };
      const failed = await post(agent, "/billing/checkout");
      expect(failed.status).toBe(502);
      expect(failed.body.error.code).toBe("billing_unavailable");
      expect(JSON.stringify(failed.body)).not.toContain("sk_test");
      expect((await ctx.db.user.findUniqueOrThrow({ where: { id: alice.id } })).stripeCustomerId).toBe("cus_new_1");

      onCreateCheckout = async () => ({ url: "https://checkout.stripe.test/c/pay_2" });
      const retried = await post(agent, "/billing/checkout");
      expect(retried.status).toBe(200);
      expect(customerCalls).toHaveLength(1); // not created a second time
    });

    it("answers 502 without leaking Stripe's message when creating the customer fails, and saves nothing", async () => {
      const { alice } = await world();
      onCreateCustomer = async () => {
        throw new Error("No such price: price_secret_detail");
      };
      const res = await post(await loginAgent(ctx.app, alice), "/billing/checkout");
      expect(res.status).toBe(502);
      expect(JSON.stringify(res.body)).not.toContain("price_secret_detail");
      expect((await ctx.db.user.findUniqueOrThrow({ where: { id: alice.id } })).stripeCustomerId).toBeNull();
      expect(logs.join("\n")).toContain("price_secret_detail"); // the real reason is logged server-side
    });

    it("takes the return addresses from configuration, never from the request", async () => {
      const { alice } = await world();
      const res = await post(await loginAgent(ctx.app, alice), "/billing/checkout", {
        successUrl: "https://evil.example/steal",
        cancelUrl: "https://evil.example/steal",
        priceId: "price_cheap",
        customerId: "cus_someone_else",
      });
      expect(res.status).toBe(200);
      expect(checkoutCalls[0]?.successUrl).toBe(`${TEST_RETURN_BASE_URL}/billing?checkout=success`);
      expect(checkoutCalls[0]?.cancelUrl).toBe(`${TEST_RETURN_BASE_URL}/billing?checkout=cancelled`);
      expect(checkoutCalls[0]?.priceId).toBe(TEST_PRICE_ID);
      expect(checkoutCalls[0]?.customerId).toBe("cus_new_1");
    });

    it("converges on ONE saved customer when two checkouts race, and both use it", async () => {
      const { alice } = await world();
      const agentOne = await loginAgent(ctx.app, alice);
      const agentTwo = await loginAgent(ctx.app, alice);
      let n = 0;
      // Worst case: Stripe's idempotency did not help and each call produced a different customer.
      onCreateCustomer = async () => {
        n += 1;
        await new Promise((r) => setTimeout(r, 30));
        return { id: `cus_race_${n}` };
      };
      const [a, b] = await Promise.all([post(agentOne, "/billing/checkout"), post(agentTwo, "/billing/checkout")]);
      expect([a.status, b.status]).toEqual([200, 200]);
      const stored = (await ctx.db.user.findUniqueOrThrow({ where: { id: alice.id } })).stripeCustomerId;
      expect(stored).toMatch(/^cus_race_[12]$/);
      expect(new Set(checkoutCalls.map((c) => c.customerId))).toEqual(new Set([stored]));
    });

    it.each(["active", "trialing", "past_due"])("refuses with 409 when the owner already has access (%s): use the portal", async (status) => {
      const { alice } = await world();
      await ctx.db.user.update({ where: { id: alice.id }, data: { stripeCustomerId: "cus_existing" } });
      await ctx.db.subscription.create({ data: { userId: alice.id, stripeSubscriptionId: "sub_1", stripeStatus: status } });
      const res = await post(await loginAgent(ctx.app, alice), "/billing/checkout");
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("already_subscribed");
      expect(stripeCalls()).toBe(0);
    });

    it.each(["canceled", "incomplete_expired", "unpaid"])("lets an owner whose subscription is %s subscribe again", async (status) => {
      const { alice } = await world();
      await ctx.db.user.update({ where: { id: alice.id }, data: { stripeCustomerId: "cus_existing" } });
      await ctx.db.subscription.create({ data: { userId: alice.id, stripeSubscriptionId: "sub_old", stripeStatus: status } });
      const res = await post(await loginAgent(ctx.app, alice), "/billing/checkout");
      expect(res.status).toBe(200);
      expect(checkoutCalls[0]?.customerId).toBe("cus_existing");
    });

    it("only ever acts for the signed-in user", async () => {
      const { alice, carol } = await world();
      await ctx.db.user.update({ where: { id: carol.id }, data: { stripeCustomerId: "cus_carol" } });
      await post(await loginAgent(ctx.app, alice), "/billing/checkout", { userId: carol.id, customerId: "cus_carol" });
      expect(checkoutCalls[0]?.userId).toBe(alice.id);
      expect(checkoutCalls[0]?.customerId).toBe("cus_new_1");
      expect((await ctx.db.user.findUniqueOrThrow({ where: { id: carol.id } })).stripeCustomerId).toBe("cus_carol");
    });
  });

  describe("POST /billing/portal", () => {
    it("returns the hosted portal address for the saved customer, returning to the billing page", async () => {
      const { alice } = await world();
      await ctx.db.user.update({ where: { id: alice.id }, data: { stripeCustomerId: "cus_existing" } });
      const res = await post(await loginAgent(ctx.app, alice), "/billing/portal");
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ url: "https://billing.stripe.test/p/session_1" });
      expect(portalCalls).toEqual([{ customerId: "cus_existing", returnUrl: `${TEST_RETURN_BASE_URL}/billing` }]);
    });

    it("has nothing to open before the owner has ever started checkout: 409, and no customer is created", async () => {
      const { alice } = await world();
      const res = await post(await loginAgent(ctx.app, alice), "/billing/portal");
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("no_billing_account");
      expect(stripeCalls()).toBe(0);
    });

    it("uses the signed-in user's customer whatever the body says", async () => {
      const { alice, carol } = await world();
      await ctx.db.user.update({ where: { id: alice.id }, data: { stripeCustomerId: "cus_alice" } });
      await ctx.db.user.update({ where: { id: carol.id }, data: { stripeCustomerId: "cus_carol" } });
      await post(await loginAgent(ctx.app, alice), "/billing/portal", { customerId: "cus_carol", returnUrl: "https://evil.example" });
      expect(portalCalls[0]).toEqual({ customerId: "cus_alice", returnUrl: `${TEST_RETURN_BASE_URL}/billing` });
    });

    it("answers 502 without leaking Stripe's message when the portal is not configured in the Dashboard", async () => {
      const { alice } = await world();
      await ctx.db.user.update({ where: { id: alice.id }, data: { stripeCustomerId: "cus_existing" } });
      onCreatePortal = async () => {
        throw new Error("No configuration provided and your test mode default configuration has not been created");
      };
      const res = await post(await loginAgent(ctx.app, alice), "/billing/portal");
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe("billing_unavailable");
      expect(JSON.stringify(res.body)).not.toContain("configuration");
    });
  });
});

describe("billing routes when billing is not configured", () => {
  const ctx = useTestApp();
  it("do not exist", async () => {
    const { alice } = await createWorld(ctx.db);
    const agent = await loginAgent(ctx.app, alice);
    expect((await agent.post("/billing/checkout").set("Origin", TEST_ORIGIN).send({})).status).toBe(404);
    expect((await agent.post("/billing/portal").set("Origin", TEST_ORIGIN).send({})).status).toBe(404);
  });
});
