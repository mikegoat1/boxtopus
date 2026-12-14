import request from "supertest";
import { createPrismaClient } from "@boxtopus/db";
import { describe, expect, it } from "vitest";
import { assertTestDatabase } from "./helpers/db.js";
import { useTestApp } from "./helpers/app.js";
import { devDatabaseUrl } from "./test-env.js";

describe("test harness and health probes", () => {
  const ctx = useTestApp();

  it("runs against the TEST database, never the dev one", async () => {
    const rows = await ctx.db.$queryRaw<{ name: string }[]>`select current_database() as name`;
    expect(rows[0]?.name).toBe("boxtopus_test");
  });

  it("refuses to run destructive helpers against any other database", async () => {
    const dev = createPrismaClient(devDatabaseUrl(), { max: 1 });
    try {
      await expect(assertTestDatabase(dev)).rejects.toThrow(/tests may only use "boxtopus_test"/);
    } finally {
      await dev.$disconnect();
    }
  });

  it("GET /health/live answers without the database", async () => {
    const res = await request(ctx.app).get("/health/live");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it("GET /health/ready is up against the real test database", async () => {
    const res = await request(ctx.app).get("/health/ready");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, db: "up" });
  });

  it("unknown routes return the stable 404 error shape", async () => {
    const res = await request(ctx.app).get("/nope");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("not_found");
  });

  it("malformed JSON is a 400, not a 500 (regression for a Step 1 bug)", async () => {
    const res = await request(ctx.app).post("/nope").set("content-type", "application/json").send("{bad");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("malformed_json");
  });
});
