import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

/**
 * Password hashing: argon2id through Node's built-in `crypto.argon2` (Node 24.7+), no dependency.
 *
 * Why these choices (see docs/plans/scout-auth-hashing-jwt-testing-2026-12-14.md):
 *   - OWASP's argon2id minimum: 19 MiB memory, 2 passes, 1 lane. p=1 because Node's async variant
 *     parallelizes across requests, not across lanes.
 *   - ALWAYS the async variant in request handlers. argon2Sync blocks the event loop (~16 ms each).
 *   - Hashes are stored as standard PHC strings, so they stay verifiable by any other argon2 library.
 *   - Unknown emails are verified against a DUMMY hash made with the same parameters, so "no such user"
 *     takes as long as "wrong password" (otherwise response time reveals which emails have accounts).
 */
export const ARGON2_PARAMS = {
  memory: 19_456, // KiB (19 MiB)
  passes: 2,
  parallelism: 1,
  tagLength: 32,
  saltLength: 16,
} as const;

export const MAX_PASSWORD_LENGTH = 128;

// Upper bounds for parameters read back out of a stored hash, so a corrupted or hostile row cannot make
// the server allocate gigabytes or spin for minutes.
const LIMITS = { memory: 262_144, passes: 10, parallelism: 4, minTag: 16, maxTag: 64, minSalt: 8, maxSalt: 64 } as const;

const argon2Async = promisify(argon2);

interface HashParams {
  memory: number;
  passes: number;
  parallelism: number;
}

const b64 = (buf: Buffer): string => buf.toString("base64").replace(/=+$/, "");
const fromB64 = (s: string): Buffer => Buffer.from(s, "base64");

/** At most N argon2 jobs at once: each holds ~19 MiB and they share the 4-thread libuv pool with fs/DNS. */
const MAX_CONCURRENT_HASHES = 4;
let running = 0;
const waiting: Array<() => void> = [];

async function limited<T>(job: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT_HASHES) {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  running += 1;
  try {
    return await job();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

function derive(password: string, salt: Buffer, params: HashParams, tagLength: number): Promise<Buffer> {
  return limited(async () => {
    const tag = await argon2Async("argon2id", {
      message: password.normalize("NFKC"),
      nonce: salt,
      parallelism: params.parallelism,
      tagLength,
      memory: params.memory,
      passes: params.passes,
    });
    return Buffer.from(tag);
  });
}

function encode(params: HashParams, salt: Buffer, tag: Buffer): string {
  return `$argon2id$v=19$m=${params.memory},t=${params.passes},p=${params.parallelism}$${b64(salt)}$${b64(tag)}`;
}

/** @internal exported for tests that need a hash made with non-default parameters. */
export async function hashPasswordWithParams(password: string, params: HashParams): Promise<string> {
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`Password must be at most ${MAX_PASSWORD_LENGTH} characters`);
  }
  const salt = randomBytes(ARGON2_PARAMS.saltLength);
  const tag = await derive(password, salt, params, ARGON2_PARAMS.tagLength);
  return encode(params, salt, tag);
}

export function hashPassword(password: string): Promise<string> {
  return hashPasswordWithParams(password, ARGON2_PARAMS);
}

const PHC = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

interface ParsedHash {
  params: HashParams;
  salt: Buffer;
  tag: Buffer;
}

/** Strict parse. Returns null for anything that is not an in-bounds argon2id v19 PHC string. */
function parse(phc: string): ParsedHash | null {
  const m = PHC.exec(phc);
  if (!m) return null;
  const params = { memory: Number(m[1]), passes: Number(m[2]), parallelism: Number(m[3]) };
  const salt = fromB64(m[4] ?? "");
  const tag = fromB64(m[5] ?? "");
  const inBounds =
    params.memory >= 8 * params.parallelism &&
    params.memory <= LIMITS.memory &&
    params.passes >= 1 &&
    params.passes <= LIMITS.passes &&
    params.parallelism >= 1 &&
    params.parallelism <= LIMITS.parallelism &&
    tag.length >= LIMITS.minTag &&
    tag.length <= LIMITS.maxTag &&
    salt.length >= LIMITS.minSalt &&
    salt.length <= LIMITS.maxSalt;
  return inBounds ? { params, salt, tag } : null;
}

export interface VerifyResult {
  ok: boolean;
  /** True when the stored hash uses weaker or different parameters than today's config. Rehash after login. */
  needsRehash: boolean;
}

const FAIL: VerifyResult = { ok: false, needsRehash: false };

/** Never throws: any malformed input is simply "not ok". */
export async function verifyPassword(password: string, phc: string): Promise<VerifyResult> {
  if (password.length > MAX_PASSWORD_LENGTH) return FAIL; // cheap rejection, no argon2 run
  const parsed = parse(phc);
  if (!parsed) return FAIL;
  try {
    const candidate = await derive(password, parsed.salt, parsed.params, parsed.tag.length);
    const ok = candidate.length === parsed.tag.length && timingSafeEqual(candidate, parsed.tag);
    const current =
      parsed.params.memory === ARGON2_PARAMS.memory &&
      parsed.params.passes === ARGON2_PARAMS.passes &&
      parsed.params.parallelism === ARGON2_PARAMS.parallelism &&
      parsed.tag.length === ARGON2_PARAMS.tagLength;
    return { ok, needsRehash: ok && !current };
  } catch {
    return FAIL;
  }
}

let dummy: Promise<string> | undefined;

/**
 * A hash nobody can log in with, built with the SAME parameters as real hashes (it reads them from the
 * same constant, so the two can never drift apart). Built once, on first use.
 */
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword(randomBytes(24).toString("base64"));
  return dummy;
}

/**
 * Burn the same CPU as a real verification. Use it when the email is unknown OR the user has no password
 * set (seeded or invited users), so response time does not reveal which emails have accounts.
 */
export async function verifyAgainstDummy(password: string): Promise<void> {
  await verifyPassword(password, await dummyHash());
}
