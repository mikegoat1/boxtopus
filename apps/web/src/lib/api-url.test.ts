import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readRootEnv, resolveApiUrl } from "./api-url";

describe("resolveApiUrl: where the web app finds the API", () => {
  it("prefers an explicit API_URL in the process environment over everything", () => {
    expect(resolveApiUrl({ API_URL: "http://api.internal:9000", API_PORT: "5000" }, { API_URL: "http://other:1", API_PORT: "6000" })).toBe("http://api.internal:9000");
  });

  it("falls back to API_URL from the repo-root .env", () => {
    expect(resolveApiUrl({}, { API_URL: "http://localhost:4100" })).toBe("http://localhost:4100");
  });

  it("builds the URL from API_PORT when only the port was changed (the case that used to break the /api proxy)", () => {
    expect(resolveApiUrl({}, { API_PORT: "5055" })).toBe("http://localhost:5055");
    expect(resolveApiUrl({ API_PORT: "5056" }, { API_PORT: "5055" })).toBe("http://localhost:5056"); // process env still wins
  });

  it("defaults to port 4000 and trims trailing slashes", () => {
    expect(resolveApiUrl({}, {})).toBe("http://localhost:4000");
    expect(resolveApiUrl({ API_URL: "http://api.test:4000//" }, {})).toBe("http://api.test:4000");
  });

  it("refuses anything that is not an http(s) URL or a valid port, loudly, instead of proxying somewhere odd", () => {
    for (const bad of ["ftp://x.test", "javascript:alert(1)", "not a url", "//evil.example"]) {
      expect(() => resolveApiUrl({ API_URL: bad }, {}), bad).toThrow(/API_URL/);
    }
    for (const bad of ["0", "70000", "abc", "40 00", "-1"]) {
      expect(() => resolveApiUrl({}, { API_PORT: bad }), bad).toThrow(/API_PORT/);
    }
  });
});

describe("readRootEnv: reads the repo-root .env, but ONLY what the web app may know", () => {
  const dirs: string[] = [];
  const envFile = (content: string) => {
    const dir = mkdtempSync(path.join(tmpdir(), "boxtopus-web-env-"));
    dirs.push(dir);
    const file = path.join(dir, ".env");
    writeFileSync(file, content);
    return file;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("returns API_URL and API_PORT, handling comments and quotes", () => {
    const file = envFile('# comment\nAPI_PORT=5055\nAPI_URL="http://localhost:5055"\n');
    expect(readRootEnv(file)).toEqual({ API_PORT: "5055", API_URL: "http://localhost:5055" });
  });

  it("NEVER exposes the database URL, the JWT secret, or the Postgres password to the web app", () => {
    const file = envFile(
      [
        "DATABASE_URL=postgresql://boxtopus:supersecret@localhost:5432/boxtopus",
        "JWT_SECRET=do-not-leak-this-0123456789abcdef-0123456789",
        "POSTGRES_PASSWORD=supersecret",
        "API_PORT=5055",
      ].join("\n"),
    );
    const env = readRootEnv(file);
    expect(Object.keys(env)).toEqual(["API_PORT"]); // nothing else survives
    expect(JSON.stringify(env)).not.toMatch(/supersecret|do-not-leak|postgresql/);
  });

  it("returns nothing (no error) when the file is missing, for example in a container with real env vars", () => {
    expect(readRootEnv(path.join(tmpdir(), "does-not-exist-boxtopus", ".env"))).toEqual({});
  });
});
