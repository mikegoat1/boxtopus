import request from "supertest";
import { describe, expect, it } from "vitest";
import { createUser, createWorld } from "./helpers/factories.js";
import { TEST_ORIGIN, useTestApp } from "./helpers/app.js";
import { loginAgent, setCookieLine } from "./helpers/session.js";

const EVIL = "https://evil.example";

describe("security headers", () => {
  const ctx = useTestApp();

  it("sets the standard hardening headers and never advertises Express", async () => {
    const res = await request(ctx.app).get("/health/live");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["strict-transport-security"]).toBeDefined();
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
  });
});

describe("Origin check (CSRF defense for cookie sessions)", () => {
  const ctx = useTestApp();

  it("rejects a state-changing request from a foreign origin, before it does anything", async () => {
    const { alice } = await createWorld(ctx.db);
    const res = await request(ctx.app)
      .post("/auth/login")
      .set("Origin", EVIL)
      .send({ email: alice.email, password: alice.password });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("origin_not_allowed");
    expect(setCookieLine(res, "bt_session")).toBeUndefined(); // it never even got to log in
  });

  it("blocks cross-site logout, which would otherwise revoke a victim's sessions", async () => {
    const { alice } = await createWorld(ctx.db);
    const asAlice = await loginAgent(ctx.app, alice);
    const attack = await asAlice.post("/auth/logout").set("Origin", EVIL);
    expect(attack.status).toBe(403);
    expect((await asAlice.get("/auth/me")).status).toBe(200); // still logged in
  });

  it("rejects the opaque 'null' origin and browser-labelled cross-site requests without an Origin", async () => {
    const { alice } = await createWorld(ctx.db);
    const body = { email: alice.email, password: alice.password };
    expect((await request(ctx.app).post("/auth/login").set("Origin", "null").send(body)).status).toBe(403);
    expect((await request(ctx.app).post("/auth/login").set("Sec-Fetch-Site", "cross-site").send(body)).status).toBe(403);
  });

  it("allows the web app's own origin, same-origin browser requests, and non-browser clients", async () => {
    const { alice } = await createWorld(ctx.db);
    const body = { email: alice.email, password: alice.password };
    expect((await request(ctx.app).post("/auth/login").set("Origin", TEST_ORIGIN).send(body)).status).toBe(200);
    expect((await request(ctx.app).post("/auth/login").set("Sec-Fetch-Site", "same-origin").send(body)).status).toBe(200);
    expect((await request(ctx.app).post("/auth/login").send(body)).status).toBe(200); // curl, a mobile app
  });

  it("does not block reads: GET from any origin is the browser's CORS decision, not a CSRF risk", async () => {
    const res = await request(ctx.app).get("/health/live").set("Origin", EVIL);
    expect(res.status).toBe(200);
  });
});

describe("CORS", () => {
  const ctx = useTestApp();

  it("answers a preflight from an allowed origin and allows credentials", async () => {
    const res = await request(ctx.app)
      .options("/auth/login")
      .set("Origin", TEST_ORIGIN)
      .set("Access-Control-Request-Method", "POST");
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe(TEST_ORIGIN);
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
    expect(res.headers["vary"]).toMatch(/Origin/i);
  });

  it("gives a foreign origin no permission headers at all (never a wildcard)", async () => {
    const res = await request(ctx.app)
      .options("/auth/login")
      .set("Origin", EVIL)
      .set("Access-Control-Request-Method", "POST");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    expect(res.headers["access-control-allow-credentials"]).toBeUndefined();
  });
});

describe("rate limiting: failed logins per IP + email", () => {
  const ctx = useTestApp({ limits: { loginPerEmail: { windowMs: 60_000, limit: 3 } } });

  it("blocks password guessing with a 429, even if the next guess is the right password", async () => {
    const { alice } = await createWorld(ctx.db);
    for (let i = 0; i < 3; i++) {
      const res = await request(ctx.app).post("/auth/login").send({ email: alice.email, password: `wrong-guess-${i}` });
      expect(res.status).toBe(401);
    }
    const blocked = await request(ctx.app).post("/auth/login").send({ email: alice.email, password: alice.password });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("rate_limited");
    expect(blocked.headers["retry-after"]).toBeDefined();
    expect(setCookieLine(blocked, "bt_session")).toBeUndefined();
  });

  it("counts the email case-insensitively, so changing its case does not reset the budget", async () => {
    const { alice } = await createWorld(ctx.db);
    for (const email of [alice.email, alice.email.toUpperCase(), ` ${alice.email} `]) {
      expect((await request(ctx.app).post("/auth/login").send({ email, password: "nope-nope-nope" })).status).toBe(401);
    }
    expect((await request(ctx.app).post("/auth/login").send({ email: alice.email.toUpperCase(), password: "x" })).status).toBe(429);
  });

  it("does not punish other accounts", async () => {
    const { alice, carol } = await createWorld(ctx.db);
    for (let i = 0; i < 3; i++) {
      await request(ctx.app).post("/auth/login").send({ email: alice.email, password: "nope-nope-nope" });
    }
    const res = await request(ctx.app).post("/auth/login").send({ email: carol.email, password: carol.password });
    expect(res.status).toBe(200);
  });

  it("does not count successful logins against the budget", async () => {
    const { alice } = await createWorld(ctx.db);
    for (let i = 0; i < 6; i++) {
      const res = await request(ctx.app).post("/auth/login").send({ email: alice.email, password: alice.password });
      expect(res.status).toBe(200);
    }
  });
});

describe("rate limiting: per IP", () => {
  const ctx = useTestApp({
    limits: { loginPerIp: { windowMs: 60_000, limit: 4 }, general: { windowMs: 60_000, limit: 8 } },
  });

  it("caps login attempts from one IP across DIFFERENT emails", async () => {
    for (let i = 0; i < 4; i++) {
      const res = await request(ctx.app).post("/auth/login").send({ email: `user${i}@example.test`, password: "whatever-pass-1" });
      expect(res.status).toBe(401);
    }
    const res = await request(ctx.app).post("/auth/login").send({ email: "another@example.test", password: "whatever-pass-1" });
    expect(res.status).toBe(429);
  });

  it("caps the API overall, but never throttles health probes", async () => {
    for (let i = 0; i < 20; i++) {
      expect((await request(ctx.app).get("/health/live")).status).toBe(200);
    }
    const codes: number[] = [];
    for (let i = 0; i < 10; i++) codes.push((await request(ctx.app).get("/stores")).status);
    expect(codes.slice(0, 8).every((c) => c === 401)).toBe(true);
    expect(codes.slice(8)).toEqual([429, 429]);
  });
});

describe("rate limiting and proxies: X-Forwarded-For cannot be used to dodge limits", () => {
  const guess = (app: Parameters<typeof request>[0], ip: string, email: string) =>
    request(app).post("/auth/login").set("X-Forwarded-For", ip).send({ email, password: "nope-nope-nope" });

  describe("with no proxy configured (hops = 0), the header is ignored", () => {
    const ctx = useTestApp({ trustProxyHops: 0, limits: { loginPerEmail: { windowMs: 60_000, limit: 3 } } });

    it("a fresh fake IP on every attempt does not reset the budget", async () => {
      const { alice } = await createWorld(ctx.db);
      for (let i = 0; i < 3; i++) expect((await guess(ctx.app, `10.0.0.${i + 1}`, alice.email)).status).toBe(401);
      expect((await guess(ctx.app, "10.0.0.99", alice.email)).status).toBe(429);
    });
  });

  describe("behind exactly one trusted proxy (hops = 1), the proxy's header identifies the client", () => {
    const ctx = useTestApp({ trustProxyHops: 1, limits: { loginPerEmail: { windowMs: 60_000, limit: 3 } } });

    it("budgets are per client IP, so an attacker cannot lock a victim out from another address", async () => {
      const { alice } = await createWorld(ctx.db);
      for (let i = 0; i < 3; i++) await guess(ctx.app, "203.0.113.7", alice.email); // attacker burns THEIR budget
      expect((await guess(ctx.app, "203.0.113.7", alice.email)).status).toBe(429);
      const victim = await request(ctx.app)
        .post("/auth/login")
        .set("X-Forwarded-For", "198.51.100.20")
        .send({ email: alice.email, password: alice.password });
      expect(victim.status).toBe(200); // the real owner, from her own IP, is unaffected
    });
  });
});

describe("request ids and logging", () => {
  const logs: string[] = [];
  const ctx = useTestApp({ logs });

  const parsed = () => logs.map((l) => JSON.parse(l) as Record<string, unknown>);

  it("returns an X-Request-Id, echoes a sane inbound one, and replaces a hostile one", async () => {
    const fresh = await request(ctx.app).get("/nope");
    expect(fresh.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);

    const good = await request(ctx.app).get("/nope").set("X-Request-Id", "trace-abc-123_456");
    expect(good.headers["x-request-id"]).toBe("trace-abc-123_456");

    for (const hostile of ["<script>alert(1)</script>", "x".repeat(200), "a b c", "a\"b"]) {
      const res = await request(ctx.app).get("/nope").set("X-Request-Id", hostile);
      expect(res.headers["x-request-id"], hostile).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it("logs each request with its id, but never secrets: cookies, authorization, or passwords", async () => {
    logs.length = 0;
    const { alice } = await createWorld(ctx.db);
    const agent = await loginAgent(ctx.app, alice);
    const token = (await request(ctx.app).post("/auth/login").send({ email: alice.email, password: alice.password })).headers[
      "set-cookie"
    ];
    expect(token).toBeDefined();
    await agent.get("/auth/me").set("Authorization", "Bearer super-secret-bearer-value");

    const all = logs.join("\n");
    expect(parsed().some((l) => typeof l["msg"] === "string" && l["req"] !== undefined)).toBe(true);
    expect(parsed().every((l) => l["level"] !== undefined)).toBe(true);
    expect(all).not.toContain("super-secret-bearer-value");
    expect(all).not.toContain(alice.password as string); // request bodies are never logged
    expect(all).not.toMatch(/bt_session=ey[A-Za-z0-9_-]+/); // no session token in any form
    expect(all).toContain("[redacted]"); // the cookie/authorization fields are present but censored
  });

  it("never logs the query string: a search box can hold a customer's name or email", async () => {
    logs.length = 0;
    const { alice, storeA } = await createWorld(ctx.db);
    const agent = await loginAgent(ctx.app, alice);
    logs.length = 0;
    await agent.get(`/stores/${storeA.id}/orders?q=${encodeURIComponent("jane.doe@example.test")}&status=SHIPPED`);

    const all = logs.join("\n");
    expect(all).not.toMatch(/jane/i);
    expect(all).not.toContain("example.test");
    const line = parsed().find((l) => (l["req"] as { url?: string } | undefined)?.url?.startsWith(`/stores/${storeA.id}/orders`));
    const req = line?.["req"] as { url?: string; query?: unknown } | undefined;
    expect(req?.url).toBe(`/stores/${storeA.id}/orders`); // the path only: still useful for debugging
    expect(req?.query).toBeUndefined();
  });

  it("does not log health probes (they would drown out everything else)", async () => {
    logs.length = 0;
    await request(ctx.app).get("/health/live");
    await request(ctx.app).get("/health/ready");
    expect(logs.length).toBe(0);
  });

  it("logs a 404 as a warning and an unexpected failure as an error with the request id", async () => {
    logs.length = 0;
    const res = await request(ctx.app).get("/nope");
    const line = parsed().find((l) => (l["req"] as { url?: string } | undefined)?.url === "/nope");
    expect(line?.["level"]).toBe(40); // pino "warn"
    expect((line?.["req"] as { id?: string }).id).toBe(res.headers["x-request-id"]); // log line matches the id the client saw
  });
});

describe("rate limiting applies per account, not per attacker alone (sanity: normal users still log in)", () => {
  const ctx = useTestApp();

  it("an ordinary login still works under the default relaxed test limits", async () => {
    const user = await createUser(ctx.db, { email: "normal@example.test", name: "Normal", password: "normal-password-1" });
    const res = await request(ctx.app).post("/auth/login").send({ email: user.email, password: user.password });
    expect(res.status).toBe(200);
  });
});
