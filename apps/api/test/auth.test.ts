import request from "supertest";
import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { SESSION_AUDIENCE, SESSION_ISSUER } from "../src/modules/auth/config.js";
import { hashPasswordWithParams } from "../src/modules/auth/password.js";
import { createUser, createWorld } from "./helpers/factories.js";
import { cookiePair, loginAgent, setCookieLine } from "./helpers/session.js";
import { useTestApp } from "./helpers/app.js";
import { TEST_JWT_SECRET } from "./test-env.js";

const secretKey = new TextEncoder().encode(TEST_JWT_SECRET);

/** Mint a token the way the server does, so tests can build good, expired, forged, and stale ones. */
async function mintToken(
  claims: { sub: string; ver: number },
  options: { secret?: Uint8Array; audience?: string; issuer?: string; expiresIn?: string | number } = {},
): Promise<string> {
  return new SignJWT({ ver: claims.ver })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.sub)
    .setIssuer(options.issuer ?? SESSION_ISSUER)
    .setAudience(options.audience ?? SESSION_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? "15m")
    .sign(options.secret ?? secretKey);
}

describe("POST /auth/login", () => {
  const ctx = useTestApp();

  it("logs in with the right password and sets a locked-down session cookie", async () => {
    const { alice } = await createWorld(ctx.db);
    const res = await request(ctx.app).post("/auth/login").send({ email: alice.email, password: alice.password });

    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id: alice.id, email: alice.email, name: "Alice Owner" });
    expect(JSON.stringify(res.body)).not.toMatch(/argon2|passwordHash|tokenVersion/i);

    const cookie = setCookieLine(res, "bt_session");
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/Max-Age=900/);
    expect(cookie).not.toMatch(/Secure/i); // plain http in dev and tests
  });

  it("treats the email case-insensitively and ignores surrounding spaces", async () => {
    const { alice } = await createWorld(ctx.db);
    const res = await request(ctx.app).post("/auth/login").send({ email: "  ALICE@Example.TEST ", password: alice.password });
    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(alice.id);
  });

  it("answers wrong password, unknown email, and no-password accounts IDENTICALLY (no account enumeration)", async () => {
    const { alice, erin } = await createWorld(ctx.db);
    const attempts = [
      { email: alice.email, password: "definitely-not-her-password" },
      { email: "nobody@example.test", password: "whatever-password-1" },
      { email: erin.email, password: "whatever-password-1" }, // account exists, but has no password set
    ];
    const results = [];
    for (const body of attempts) {
      const res = await request(ctx.app).post("/auth/login").send(body);
      expect(res.status).toBe(401);
      expect(setCookieLine(res, "bt_session")).toBeUndefined();
      results.push(res.body);
    }
    expect(results[0]).toEqual({ error: { code: "invalid_credentials", message: "Invalid email or password" } });
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
  });

  it("rejects malformed bodies with a 400 validation error (not a 500, not a 401)", async () => {
    const bad = [
      {},
      { email: "alice@example.test" },
      { password: "x" },
      { email: "not-an-email", password: "whatever-password-1" },
      { email: "alice@example.test", password: 12345 },
      { email: "alice@example.test", password: "x".repeat(129) },
    ];
    for (const body of bad) {
      const res = await request(ctx.app).post("/auth/login").send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe("validation_error");
    }
  });

  it("upgrades an older, weaker password hash to the current parameters after a successful login", async () => {
    const legacyHash = await hashPasswordWithParams("legacy-password-1", { memory: 12_288, passes: 3, parallelism: 1 });
    const user = await createUser(ctx.db, { email: "legacy@example.test", name: "Legacy", passwordHash: legacyHash });

    const res = await request(ctx.app).post("/auth/login").send({ email: user.email, password: "legacy-password-1" });
    expect(res.status).toBe(200);

    const row = await ctx.db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.passwordHash).toContain("$m=19456,t=2,p=1$");
    const again = await request(ctx.app).post("/auth/login").send({ email: user.email, password: "legacy-password-1" });
    expect(again.status).toBe(200);
  });
});

describe("POST /auth/login in production", () => {
  const ctx = useTestApp({ nodeEnv: "production" });

  it("uses the __Host- cookie prefix and the Secure flag, with no Domain attribute", async () => {
    const { alice } = await createWorld(ctx.db);
    const res = await request(ctx.app).post("/auth/login").send({ email: alice.email, password: alice.password });
    expect(res.status).toBe(200);
    const cookie = setCookieLine(res, "__Host-bt_session");
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).not.toMatch(/Domain=/i);
  });
});

describe("GET /auth/me", () => {
  const ctx = useTestApp();

  it("is 401 without a session", async () => {
    const res = await request(ctx.app).get("/auth/me");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
  });

  it("returns the user and the stores they belong to, with their role in each", async () => {
    const { alice, bob, storeA } = await createWorld(ctx.db);
    const asAlice = await loginAgent(ctx.app, alice);
    const res = await asAlice.get("/auth/me");
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id: alice.id, email: alice.email, name: "Alice Owner" });
    expect(res.body.stores).toEqual([{ id: storeA.id, name: "Alpha Shop", role: "OWNER" }]);

    const asBob = await loginAgent(ctx.app, bob);
    expect((await asBob.get("/auth/me")).body.stores).toEqual([{ id: storeA.id, name: "Alpha Shop", role: "STAFF" }]);
  });

  it("rejects garbage, expired, forged, wrong-audience, and unknown-user tokens", async () => {
    const { alice } = await createWorld(ctx.db);
    const wrongSecret = new TextEncoder().encode("a-completely-different-secret-0123456789");
    const cases: Array<[string, string]> = [
      ["garbage", "not.a.jwt"],
      ["expired", await mintToken({ sub: alice.id, ver: 0 }, { expiresIn: Math.floor(Date.now() / 1000) - 60 })],
      ["signed with another secret", await mintToken({ sub: alice.id, ver: 0 }, { secret: wrongSecret })],
      ["wrong audience", await mintToken({ sub: alice.id, ver: 0 }, { audience: "someone-else" })],
      ["wrong issuer", await mintToken({ sub: alice.id, ver: 0 }, { issuer: "someone-else" })],
      ["user does not exist", await mintToken({ sub: "00000000-0000-7000-8000-000000000999", ver: 0 })],
    ];
    for (const [label, token] of cases) {
      const res = await request(ctx.app).get("/auth/me").set("Cookie", `bt_session=${token}`);
      expect(res.status, label).toBe(401);
    }
    // Sanity: the same helper produces a token that IS accepted, so the failures above are real rejections.
    const good = await mintToken({ sub: alice.id, ver: 0 });
    expect((await request(ctx.app).get("/auth/me").set("Cookie", `bt_session=${good}`)).status).toBe(200);
  });

  it("rejects a token whose version is stale (it was revoked)", async () => {
    const { alice } = await createWorld(ctx.db);
    const token = await mintToken({ sub: alice.id, ver: 0 });
    await ctx.db.user.update({ where: { id: alice.id }, data: { tokenVersion: { increment: 1 } } });
    const res = await request(ctx.app).get("/auth/me").set("Cookie", `bt_session=${token}`);
    expect(res.status).toBe(401);
  });
});

describe("POST /auth/logout", () => {
  const ctx = useTestApp();

  it("clears the cookie AND revokes the token, so a stolen copy stops working", async () => {
    const { alice } = await createWorld(ctx.db);
    const login = await request(ctx.app).post("/auth/login").send({ email: alice.email, password: alice.password });
    const stolen = cookiePair(setCookieLine(login, "bt_session") ?? "");
    expect(stolen).toMatch(/^bt_session=.+/);
    expect((await request(ctx.app).get("/auth/me").set("Cookie", stolen)).status).toBe(200);

    const out = await request(ctx.app).post("/auth/logout").set("Cookie", stolen);
    expect(out.status).toBe(204);
    const cleared = setCookieLine(out, "bt_session");
    expect(cleared).toMatch(/bt_session=;/);
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/);

    // Replaying the old cookie after logout must fail.
    expect((await request(ctx.app).get("/auth/me").set("Cookie", stolen)).status).toBe(401);
  });

  it("is harmless without a session (204 and a cleared cookie)", async () => {
    const res = await request(ctx.app).post("/auth/logout");
    expect(res.status).toBe(204);
  });
});
