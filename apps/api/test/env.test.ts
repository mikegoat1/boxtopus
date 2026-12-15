import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.js";

const base = {
  DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
  JWT_SECRET: "a-perfectly-good-secret-of-more-than-32-bytes",
  SECRETS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
};

describe("loadEnv", () => {
  it("accepts a minimal development environment and fills in safe defaults", () => {
    const env = loadEnv({ ...base });
    expect(env.NODE_ENV).toBe("development");
    expect(env.API_PORT).toBe(4000);
    expect(env.TRUST_PROXY_HOPS).toBe(0);
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.ALLOWED_ORIGINS).toEqual(["http://localhost:3000"]); // development convenience only
  });

  it("parses a comma-separated origin allowlist and trims it", () => {
    const env = loadEnv({ ...base, ALLOWED_ORIGINS: "https://app.example.com, http://localhost:3000" });
    expect(env.ALLOWED_ORIGINS).toEqual(["https://app.example.com", "http://localhost:3000"]);
  });

  it("rejects wildcards, paths, and non-URLs in the origin allowlist", () => {
    for (const bad of ["*", "https://app.example.com/path", "not a url", "https://app.example.com/", "ftp://x.test"]) {
      expect(() => loadEnv({ ...base, ALLOWED_ORIGINS: bad }), bad).toThrow(/ALLOWED_ORIGINS/);
    }
  });

  it("rejects a JWT secret shorter than 32 bytes", () => {
    expect(() => loadEnv({ ...base, JWT_SECRET: "too-short" })).toThrow(/JWT_SECRET/);
  });

  it("validates the proxy hop count and log level", () => {
    expect(loadEnv({ ...base, TRUST_PROXY_HOPS: "2" }).TRUST_PROXY_HOPS).toBe(2);
    expect(() => loadEnv({ ...base, TRUST_PROXY_HOPS: "-1" })).toThrow(/TRUST_PROXY_HOPS/);
    expect(() => loadEnv({ ...base, TRUST_PROXY_HOPS: "banana" })).toThrow(/TRUST_PROXY_HOPS/);
    expect(() => loadEnv({ ...base, LOG_LEVEL: "shouting" })).toThrow(/LOG_LEVEL/);
  });

  describe("in production", () => {
    const prod = { ...base, NODE_ENV: "production", ALLOWED_ORIGINS: "https://app.example.com" };

    it("accepts a complete production configuration", () => {
      expect(loadEnv(prod).NODE_ENV).toBe("production");
    });

    it("refuses the placeholder JWT secret that is committed in .env.example", () => {
      expect(() => loadEnv({ ...prod, JWT_SECRET: "local-dev-only-secret-change-me-0123456789abcdef" })).toThrow(/JWT_SECRET/);
    });

    it("requires an explicit origin allowlist: no silent localhost default", () => {
      const { ALLOWED_ORIGINS: _omit, ...withoutOrigins } = prod;
      expect(() => loadEnv(withoutOrigins)).toThrow(/ALLOWED_ORIGINS/);
    });

    it("refuses localhost origins", () => {
      expect(() => loadEnv({ ...prod, ALLOWED_ORIGINS: "http://localhost:3000" })).toThrow(/ALLOWED_ORIGINS/);
    });
  });
});

describe("loadEnv: SECRETS_ENCRYPTION_KEY", () => {
  const { SECRETS_ENCRYPTION_KEY: _unused, ...withBase } = base; // base minus the key under test
  const goodKey = Buffer.alloc(32, 7).toString("base64");

  it("is required and must be exactly 32 bytes of base64", () => {
    expect(() => loadEnv({ ...withBase })).toThrow(/SECRETS_ENCRYPTION_KEY/);
    expect(() => loadEnv({ ...withBase, SECRETS_ENCRYPTION_KEY: "short" })).toThrow(/SECRETS_ENCRYPTION_KEY/);
    expect(loadEnv({ ...withBase, SECRETS_ENCRYPTION_KEY: goodKey }).SECRETS_ENCRYPTION_KEY).toBe(goodKey);
  });

  it("refuses the placeholder from .env.example in production", () => {
    const placeholder = Buffer.from("local-dev-only-key-0123456789abc").toString("base64");
    expect(loadEnv({ ...withBase, SECRETS_ENCRYPTION_KEY: placeholder }).SECRETS_ENCRYPTION_KEY).toBe(placeholder); // fine in dev
    expect(() => loadEnv({ ...withBase, NODE_ENV: "production", ALLOWED_ORIGINS: "https://app.example.com", SECRETS_ENCRYPTION_KEY: placeholder })).toThrow(/placeholder/);
  });
});

describe("loadEnv: WOO_SYNC_INTERVAL_MINUTES", () => {
  const withKey = { ...base };
  it("defaults to 15, accepts 0 (off), and rejects nonsense", () => {
    expect(loadEnv({ ...withKey }).WOO_SYNC_INTERVAL_MINUTES).toBe(15);
    expect(loadEnv({ ...withKey, WOO_SYNC_INTERVAL_MINUTES: "0" }).WOO_SYNC_INTERVAL_MINUTES).toBe(0);
    for (const bad of ["-1", "abc", "2000", "1.5"]) expect(() => loadEnv({ ...withKey, WOO_SYNC_INTERVAL_MINUTES: bad }), bad).toThrow(/WOO_SYNC_INTERVAL_MINUTES/);
  });

  describe("AI assistant", () => {
    const prod = { ...base, NODE_ENV: "production", ALLOWED_ORIGINS: "https://app.example.com", JWT_SECRET: "x".repeat(40), SECRETS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64") };

    it("is off by default", () => {
      expect(loadEnv({ ...base }).AI_PROVIDER).toBeUndefined();
    });

    it("anthropic needs its key; the model is optional", () => {
      expect(() => loadEnv({ ...base, AI_PROVIDER: "anthropic" })).toThrow(/ANTHROPIC_API_KEY/);
      expect(loadEnv({ ...base, AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "sk-ant-abc" }).AI_PROVIDER).toBe("anthropic");
      expect(() => loadEnv({ ...base, AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "nope" })).toThrow(/ANTHROPIC_API_KEY/);
    });

    it("bedrock needs the API key, a region and a model", () => {
      const bedrock = { AI_PROVIDER: "bedrock", AWS_BEARER_TOKEN_BEDROCK: "bedrock-api-key-1234", AWS_REGION: "us-east-1", AI_MODEL: "us.anthropic.claude-test:0" };
      expect(loadEnv({ ...base, ...bedrock }).AWS_REGION).toBe("us-east-1");
      for (const missing of ["AWS_BEARER_TOKEN_BEDROCK", "AWS_REGION", "AI_MODEL"]) {
        const partial = Object.fromEntries(Object.entries(bedrock).filter(([k]) => k !== missing));
        expect(() => loadEnv({ ...base, ...partial }), missing).toThrow(new RegExp(missing));
      }
      expect(() => loadEnv({ ...base, ...bedrock, AWS_REGION: "evil.test/x" })).toThrow(/AWS_REGION/);
    });

    it("refuses an unknown provider, and the mock in production", () => {
      expect(() => loadEnv({ ...base, AI_PROVIDER: "openai" })).toThrow(/AI_PROVIDER/);
      expect(loadEnv({ ...base, AI_PROVIDER: "mock" }).AI_PROVIDER).toBe("mock");
      expect(() => loadEnv({ ...prod, AI_PROVIDER: "mock" })).toThrow(/not allowed in production/);
    });
  });

  describe("customer email (Resend)", () => {
    const resend = { RESEND_API_KEY: "re_abc123", NOTIFY_FROM: "Boxtopus <orders@example.com>" };

    it("is off by default and accepts both together", () => {
      expect(loadEnv({ ...base }).RESEND_API_KEY).toBeUndefined();
      expect(loadEnv({ ...base, ...resend }).NOTIFY_FROM).toBe("Boxtopus <orders@example.com>");
      expect(loadEnv({ ...base, ...resend, NOTIFY_FROM: "orders@example.com" }).NOTIFY_FROM).toBe("orders@example.com");
    });

    it("needs both or neither, and rejects malformed values", () => {
      expect(() => loadEnv({ ...base, RESEND_API_KEY: "re_abc123" })).toThrow(/set together/);
      expect(() => loadEnv({ ...base, NOTIFY_FROM: "orders@example.com" })).toThrow(/set together/);
      expect(() => loadEnv({ ...base, ...resend, RESEND_API_KEY: "sk_abc" })).toThrow(/RESEND_API_KEY/);
      for (const bad of ["no-at-sign", "a@b.test\nBcc: x@y.test", "Name <not an address>"]) {
        expect(() => loadEnv({ ...base, ...resend, NOTIFY_FROM: bad }), bad).toThrow(/NOTIFY_FROM/);
      }
    });
  });

  describe("Stripe billing", () => {
    const stripe = { STRIPE_SECRET_KEY: "sk_test_abc123", STRIPE_WEBHOOK_SECRET: "whsec_abc123", STRIPE_PRICE_ID: "price_abc123" };

    it("is off by default", () => {
      const env = loadEnv({ ...base });
      expect(env.STRIPE_SECRET_KEY).toBeUndefined();
      expect(env.STRIPE_PRICE_ID).toBeUndefined();
    });

    it("accepts all three together", () => {
      const env = loadEnv({ ...base, ...stripe });
      expect(env.STRIPE_SECRET_KEY).toBe("sk_test_abc123");
      expect(env.STRIPE_PRICE_ID).toBe("price_abc123");
    });

    it("rejects a partial set, and malformed values", () => {
      for (const missing of Object.keys(stripe)) {
        const partial = Object.fromEntries(Object.entries(stripe).filter(([k]) => k !== missing));
        expect(() => loadEnv({ ...base, ...partial }), `without ${missing}`).toThrow(/set together/);
      }
      expect(() => loadEnv({ ...base, ...stripe, STRIPE_SECRET_KEY: "pk_test_abc" })).toThrow(/STRIPE_SECRET_KEY/);
      expect(() => loadEnv({ ...base, ...stripe, STRIPE_WEBHOOK_SECRET: "nope" })).toThrow(/STRIPE_WEBHOOK_SECRET/);
      expect(() => loadEnv({ ...base, ...stripe, STRIPE_PRICE_ID: "prod_abc" })).toThrow(/STRIPE_PRICE_ID/);
    });

    it("refuses a test-mode key in production", () => {
      const prod = { ...base, NODE_ENV: "production", ALLOWED_ORIGINS: "https://app.example.com", JWT_SECRET: "x".repeat(40), SECRETS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64") };
      expect(() => loadEnv({ ...prod, ...stripe })).toThrow(/test-mode key/);
      expect(loadEnv({ ...prod, ...stripe, STRIPE_SECRET_KEY: "sk_live_abc" }).STRIPE_SECRET_KEY).toBe("sk_live_abc");
    });

    it("takes APP_BASE_URL as a bare origin, and refuses a local one in production", () => {
      expect(loadEnv({ ...base, APP_BASE_URL: "https://app.example.com" }).APP_BASE_URL).toBe("https://app.example.com");
      for (const bad of ["app.example.com", "https://app.example.com/", "https://app.example.com/billing", "ftp://x.test"]) {
        expect(() => loadEnv({ ...base, APP_BASE_URL: bad }), bad).toThrow(/APP_BASE_URL/);
      }
      const prod = { ...base, NODE_ENV: "production", ALLOWED_ORIGINS: "https://app.example.com", JWT_SECRET: "x".repeat(40), SECRETS_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64") };
      expect(() => loadEnv({ ...prod, APP_BASE_URL: "http://localhost:3000" })).toThrow(/local address/);
    });
  });
});
