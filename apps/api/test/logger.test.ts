import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.js";
import { createLogger } from "../src/logger.js";

function capture(format?: "json" | "gcp") {
  const lines: string[] = [];
  const logger = createLogger("info", { write: (line: string) => void lines.push(line) }, format);
  return { logger, parsed: () => lines.map((l) => JSON.parse(l) as Record<string, unknown>) };
}

describe("log format", () => {
  it("defaults to pino's own JSON (numeric level, msg)", () => {
    const { logger, parsed } = capture();
    logger.info("hello");
    expect(parsed()[0]).toMatchObject({ level: 30, msg: "hello" });
  });

  it("gcp format uses Cloud Logging's field names so severity and message show up", () => {
    const { logger, parsed } = capture("gcp");
    logger.info("hello");
    logger.warn("careful");
    logger.error({ err: new Error("boom") }, "failed");
    const [info, warn, error] = parsed();
    expect(info).toMatchObject({ severity: "INFO", message: "hello" });
    expect(warn).toMatchObject({ severity: "WARNING", message: "careful" });
    expect(error).toMatchObject({ severity: "ERROR", message: "failed" });
    for (const line of [info, warn, error]) {
      expect(line).not.toHaveProperty("level");
      expect(line).not.toHaveProperty("msg");
    }
  });

  it("maps every pino level to a Cloud Logging severity", () => {
    const lines: string[] = [];
    const logger = createLogger("trace", { write: (l: string) => void lines.push(l) }, "gcp");
    for (const level of ["trace", "debug", "info", "warn", "error", "fatal"] as const) logger[level]("x");
    expect(lines.map((l) => (JSON.parse(l) as { severity: string }).severity)).toEqual(["DEBUG", "DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]);
  });

  it("still redacts secrets in gcp format", () => {
    const { logger, parsed } = capture("gcp");
    logger.info({ req: { headers: { cookie: "session=secret-token", authorization: "Bearer abc" } }, user: { password: "hunter2" } }, "request");
    const text = JSON.stringify(parsed());
    expect(text).not.toMatch(/secret-token|Bearer abc|hunter2/);
    expect(text).toContain("[redacted]");
  });
});

describe("LOG_FORMAT env", () => {
  const base = {
    DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
    JWT_SECRET: "a-perfectly-good-secret-of-more-than-32-bytes",
    SECRETS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  };
  it("defaults to json, accepts gcp, rejects anything else", () => {
    expect(loadEnv({ ...base }).LOG_FORMAT).toBe("json");
    expect(loadEnv({ ...base, LOG_FORMAT: "gcp" }).LOG_FORMAT).toBe("gcp");
    expect(() => loadEnv({ ...base, LOG_FORMAT: "xml" })).toThrow(/LOG_FORMAT/);
  });
});
