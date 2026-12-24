import { DEV_USER_PASSWORD_HASH, Role } from "@boxtopus/db";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { useTestApp } from "./helpers/app.js";
import { addMember, createStore, createUser } from "./helpers/factories.js";
import { signSession, verifySession } from "../src/modules/auth/token.js";

describe("public demo", () => {
  const ctx = useTestApp({ demo: true });
  async function seed() {
    const owner = await createUser(ctx.db, { email: "owner@example.test", name: "Owner" });
    const store = await createStore(ctx.db, owner.id, "Tidepool Tees");
    const staff = await createUser(ctx.db, { email: "staff.a@boxtopus.test", name: "Sam", passwordHash: DEV_USER_PASSWORD_HASH });
    await addMember(ctx.db, store.id, staff.id, Role.STAFF);
    return { staff, store, owner };
  }
  it("ignores requested identities and limits visitors to the sample orders", async () => {
    const { store, staff, owner } = await seed();
    const agent = request.agent(ctx.app);
    await agent.post("/auth/demo").send({ email: owner.email }).expect(204);
    const me = await agent.get("/auth/me").expect(200);
    expect(me.body.user.id).toBe(staff.id);
    await agent.get("/stores").expect(200);
    await agent.get(`/stores/${store.id}/orders`).expect(200);
    await agent.get(`/stores/${store.id}/orders/export.csv`).expect(403);
    await agent.put(`/stores/${store.id}/woo`).expect(403);
    await agent.post("/auth/login").expect(403);
    await agent.post("/billing/checkout").expect(403);
    const other = await createStore(ctx.db, owner.id, "Another shop");
    await addMember(ctx.db, other.id, staff.id, Role.STAFF);
    await agent.get("/auth/me").expect(403);
    await agent.post("/auth/demo").expect(403);
  });
  it("keeps logout local to each visitor", async () => {
    await seed();
    const a = request.agent(ctx.app);
    const b = request.agent(ctx.app);
    await a.post("/auth/demo").expect(204);
    await b.post("/auth/demo").expect(204);
    await a.post("/auth/logout").expect(204);
    await a.get("/auth/me").expect(401);
    await b.get("/auth/me").expect(200);
  });
  it("separates demo and regular sessions", async () => {
    const { staff } = await seed();
    const regular = { ...ctx.config, demo: false };
    const claims = { userId: staff.id, tokenVersion: 0 };
    expect(await verifySession(regular, await signSession(ctx.config, claims))).toBeNull();
    expect(await verifySession(ctx.config, await signSession(regular, claims))).toBeNull();
  });
});
