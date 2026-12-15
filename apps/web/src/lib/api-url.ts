import { readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

/**
 * Where the web app finds the API.
 *
 * The repo-root `.env` is the single place a developer changes `API_PORT` / `API_URL`, but Next.js only
 * loads `.env` files from `apps/web`. So we read the root file ourselves, and ONLY these two keys:
 * the web app must never hold DATABASE_URL, JWT_SECRET or POSTGRES_PASSWORD.
 *
 * No `server-only` import on purpose: `next.config.ts` imports this file too.
 */

const ALLOWED_KEYS = ["API_URL", "API_PORT"] as const;
type AllowedKey = (typeof ALLOWED_KEYS)[number];
export type ApiEnv = Readonly<Record<string, string | undefined>>;

const DEFAULT_PORT = "4000";

function parseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`API_URL must be an http(s) URL, got "${value}"`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`API_URL must be an http(s) URL, got "${value}"`);
  }
  return value.replace(/\/+$/, "");
}

function parsePort(value: string): string {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new Error(`API_PORT must be a port number between 1 and 65535, got "${value}"`);
  }
  return String(port);
}

const present = (value: string | undefined) => (value?.trim() ? value.trim() : undefined);

/** Precedence: process env (URL, then port), then the repo-root .env (URL, then port), then port 4000. */
export function resolveApiUrl(env: ApiEnv, rootEnv: ApiEnv): string {
  for (const source of [env, rootEnv]) {
    const url = present(source.API_URL);
    if (url) return parseUrl(url);
    const port = present(source.API_PORT);
    if (port) return `http://localhost:${parsePort(port)}`;
  }
  return `http://localhost:${DEFAULT_PORT}`;
}

/** Read the repo-root .env, returning only API_URL and API_PORT. A missing file is fine (containers use real env vars). */
export function readRootEnv(file: string = path.resolve(process.cwd(), "../../.env")): ApiEnv {
  let parsed: Record<string, string | undefined>;
  try {
    // Intentional runtime read of the repo-root .env (outside this app), so tell Turbopack not to trace the whole project.
    parsed = parseEnv(readFileSync(/*turbopackIgnore: true*/ file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  const out: Partial<Record<AllowedKey, string>> = {};
  for (const key of ALLOWED_KEYS) {
    if (parsed[key] !== undefined) out[key] = parsed[key];
  }
  return out;
}

/** The API base URL for this process. */
export function apiUrl(): string {
  return resolveApiUrl(process.env, readRootEnv());
}
