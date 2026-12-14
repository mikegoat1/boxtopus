import { Role } from "@boxtopus/db";
import { describe, expect, it } from "vitest";
import { createWorld } from "./helpers/factories.js";
import { loginAgent } from "./helpers/session.js";
import { useTestApp } from "./helpers/app.js";
import request from "supertest";

const NO_SUCH_STORE = "00000000-0000-7000-8000-00000000dead";

describe("tenancy: stores and roles", () => {
  const ctx = useTestApp();

  describe("without a session", () => {
    it("every store route is 401", async () => {
      const { storeA } = await createWorld(ctx.db);
      for (const path of ["/stores", `/stores/${storeA.id}`, `/stores/${storeA.id}/members`]) {
        const res = await request(ctx.app).get(path);
        expect(res.status, path).toBe(401);
        expect(res.body.error.code).toBe("unauthorized");
      }
    });
  });

  describe("GET /stores (my stores)", () => {
    it("lists only the stores the caller belongs to, with their own role", async () => {
      const { alice, bob, carol, dave, storeA, storeB } = await createWorld(ctx.db);
      const list = async (u: { email: string; password: string | null }) =>
        (await (await loginAgent(ctx.app, u)).get("/stores")).body.stores;

      expect(await list(alice)).toEqual([{ id: storeA.id, name: "Alpha Shop", role: "OWNER" }]);
      expect(await list(bob)).toEqual([{ id: storeA.id, name: "Alpha Shop", role: "STAFF" }]);
      expect(await list(carol)).toEqual([{ id: storeB.id, name: "Bravo Shop", role: "OWNER" }]);
      expect(await list(dave)).toEqual([]);
    });

    it("ignores a storeId smuggled in the query string or body: the server decides, not the client", async () => {
      const { alice, storeA, storeB } = await createWorld(ctx.db);
      const asAlice = await loginAgent(ctx.app, alice);
      const viaQuery = await asAlice.get(`/stores?storeId=${storeB.id}`);
      expect(viaQuery.status).toBe(200);
      expect(viaQuery.body.stores.map((s: { id: string }) => s.id)).toEqual([storeA.id]);

      const viaHeader = await asAlice.get("/stores").set("X-Store-Id", storeB.id);
      expect(viaHeader.body.stores.map((s: { id: string }) => s.id)).toEqual([storeA.id]);
    });
  });

  describe("GET /stores/:storeId", () => {
    it("shows the store and the caller's role to its members", async () => {
      const { alice, bob, storeA } = await createWorld(ctx.db);
      const asAlice = await (await loginAgent(ctx.app, alice)).get(`/stores/${storeA.id}`);
      expect(asAlice.status).toBe(200);
      expect(asAlice.body.store).toEqual({ id: storeA.id, name: "Alpha Shop", role: "OWNER", timezone: "UTC", currency: "USD" });

      const asBob = await (await loginAgent(ctx.app, bob)).get(`/stores/${storeA.id}`);
      expect(asBob.status).toBe(200);
      expect(asBob.body.store.role).toBe("STAFF");
    });

    it("is 404 for a store the caller does not belong to, IDENTICAL to a store that does not exist", async () => {
      const { alice, bob, carol, dave, storeA, storeB } = await createWorld(ctx.db);

      const outsider = await (await loginAgent(ctx.app, carol)).get(`/stores/${storeA.id}`); // another store's owner
      const nobody = await (await loginAgent(ctx.app, dave)).get(`/stores/${storeA.id}`); // member of nothing
      const staffElsewhere = await (await loginAgent(ctx.app, bob)).get(`/stores/${storeB.id}`); // STAFF of A reading B
      const missing = await (await loginAgent(ctx.app, alice)).get(`/stores/${NO_SUCH_STORE}`);

      for (const res of [outsider, nobody, staffElsewhere, missing]) {
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe("not_found");
      }
      // No existence oracle: "exists but not yours" must look exactly like "does not exist".
      expect(outsider.body).toEqual(missing.body);
      expect(staffElsewhere.body).toEqual(missing.body);
    });

    it("rejects a malformed store id with a 400", async () => {
      const { alice } = await createWorld(ctx.db);
      const res = await (await loginAgent(ctx.app, alice)).get("/stores/not-a-uuid");
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("validation_error");
    });
  });

  describe("GET /stores/:storeId/members (OWNER only)", () => {
    it("lets an OWNER see their own store's members, and only those", async () => {
      const { alice, bob, storeA } = await createWorld(ctx.db);
      const res = await (await loginAgent(ctx.app, alice)).get(`/stores/${storeA.id}/members`);
      expect(res.status).toBe(200);
      const members = res.body.members as Array<{ userId: string; email: string; role: string }>;
      expect(members.map((m) => [m.email, m.role]).sort()).toEqual(
        [
          [alice.email, "OWNER"],
          [bob.email, "STAFF"],
        ].sort(),
      );
      expect(JSON.stringify(res.body)).not.toMatch(/argon2|passwordHash|tokenVersion|stripe/i);
    });

    it("is 403 for STAFF: a member, but not allowed (the caller KNOWS the store exists)", async () => {
      const { bob, storeA } = await createWorld(ctx.db);
      const res = await (await loginAgent(ctx.app, bob)).get(`/stores/${storeA.id}/members`);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("forbidden");
    });

    it("is 404 across tenants: Store B's owner cannot see Store A's members, nor Alice Store B's", async () => {
      const { alice, carol, dave, storeA, storeB } = await createWorld(ctx.db);
      expect((await (await loginAgent(ctx.app, carol)).get(`/stores/${storeA.id}/members`)).status).toBe(404);
      expect((await (await loginAgent(ctx.app, alice)).get(`/stores/${storeB.id}/members`)).status).toBe(404);
      expect((await (await loginAgent(ctx.app, dave)).get(`/stores/${storeA.id}/members`)).status).toBe(404);
    });

    it("reads the role from the database on EVERY request, so a demotion takes effect immediately", async () => {
      const { alice, storeA } = await createWorld(ctx.db);
      const asAlice = await loginAgent(ctx.app, alice);
      expect((await asAlice.get(`/stores/${storeA.id}/members`)).status).toBe(200);

      // Demoted after her token was issued. A role baked into the token would still say OWNER.
      await ctx.db.storeMember.update({
        where: { userId_storeId: { userId: alice.id, storeId: storeA.id } },
        data: { role: Role.STAFF },
      });
      expect((await asAlice.get(`/stores/${storeA.id}/members`)).status).toBe(403);

      // Removed from the store entirely: it now looks like the store does not exist.
      await ctx.db.storeMember.delete({
        where: { userId_storeId: { userId: alice.id, storeId: storeA.id } },
      });
      expect((await asAlice.get(`/stores/${storeA.id}/members`)).status).toBe(404);
    });
  });
});
