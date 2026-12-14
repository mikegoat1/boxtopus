import { describe, expect, it } from "vitest";
import {
  ARGON2_PARAMS,
  MAX_PASSWORD_LENGTH,
  dummyHash,
  hashPassword,
  hashPasswordWithParams,
  verifyAgainstDummy,
  verifyPassword,
} from "../src/modules/auth/password.js";

// Produced by an INDEPENDENT implementation (@node-rs/argon2 2.2.2) for the password below, with
// m=19456 KiB, t=2, p=1. If our hand-built PHC format ever disagrees with the reference, this fails.
const REFERENCE_PASSWORD = "correct horse battery staple";
const REFERENCE_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$xoVxtjzmisuDEDv6YH8/8Q$w+yj8kzpvOHnTQmb8+7ahQ7vvZWDU9aqVfNQZv6nyrE";

const PHC_PATTERN = /^\$argon2id\$v=19\$m=\d+,t=\d+,p=\d+\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/;

describe("password hashing (argon2id via node:crypto)", () => {
  it("produces a PHC string with the configured OWASP parameters", async () => {
    const hash = await hashPassword("a-good-password");
    expect(hash).toMatch(PHC_PATTERN);
    expect(hash).toContain(`$m=${ARGON2_PARAMS.memory},t=${ARGON2_PARAMS.passes},p=${ARGON2_PARAMS.parallelism}$`);
  });

  it("accepts the right password and rejects the wrong one", async () => {
    const hash = await hashPassword("a-good-password");
    expect(await verifyPassword("a-good-password", hash)).toEqual({ ok: true, needsRehash: false });
    expect((await verifyPassword("a-good-passwore", hash)).ok).toBe(false);
    expect((await verifyPassword("", hash)).ok).toBe(false);
  });

  it("uses a fresh random salt: the same password never hashes the same way twice", async () => {
    const [a, b] = await Promise.all([hashPassword("same"), hashPassword("same")]);
    expect(a).not.toBe(b);
    expect((await verifyPassword("same", a)).ok).toBe(true);
    expect((await verifyPassword("same", b)).ok).toBe(true);
  });

  it("verifies a hash made by an independent implementation (interop)", async () => {
    expect(await verifyPassword(REFERENCE_PASSWORD, REFERENCE_HASH)).toEqual({ ok: true, needsRehash: false });
    expect((await verifyPassword("correct horse battery stapler", REFERENCE_HASH)).ok).toBe(false);
  });

  it("treats visually identical Unicode as the same password (NFKC)", async () => {
    const composed = "café"; // é as one code point
    const decomposed = "café"; // e + combining accent
    const hash = await hashPassword(composed);
    expect((await verifyPassword(decomposed, hash)).ok).toBe(true);
  });

  it("rejects over-long passwords without doing the expensive work", async () => {
    const tooLong = "x".repeat(MAX_PASSWORD_LENGTH + 1);
    await expect(hashPassword(tooLong)).rejects.toThrow(/at most 128/);
    const started = performance.now();
    const result = await verifyPassword(tooLong, REFERENCE_HASH);
    expect(result.ok).toBe(false);
    expect(performance.now() - started).toBeLessThan(10); // no argon2 run
  });

  it("flags hashes made with older or weaker parameters for rehash, but still verifies them", async () => {
    const weaker = await hashPasswordWithParams("legacy-user", { memory: 12_288, passes: 3, parallelism: 1 });
    expect(await verifyPassword("legacy-user", weaker)).toEqual({ ok: true, needsRehash: true });
  });

  it("fails closed (never throws) on malformed, wrong-algorithm, or hostile hash strings", async () => {
    const hostile = [
      "",
      "not a hash",
      "$argon2i$v=19$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$dGFndGFndGFndGFndGFndGFndGFndGFn", // wrong variant
      "$argon2id$v=16$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$dGFndGFndGFndGFndGFndGFndGFndGFn", // old version
      "$argon2id$v=19$m=99999999,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$dGFndGFndGFndGFndGFndGFndGFndGFn", // memory bomb
      "$argon2id$v=19$m=19456,t=999,p=1$c2FsdHNhbHRzYWx0c2FsdA$dGFndGFndGFndGFndGFndGFndGFndGFn", // time bomb
      "$argon2id$v=19$m=19456,t=2,p=1$$",
    ];
    for (const bad of hostile) {
      await expect(verifyPassword("whatever", bad)).resolves.toEqual({ ok: false, needsRehash: false });
    }
  });
});

describe("dummy hash (login timing and user-enumeration defense)", () => {
  it("is built with exactly the live parameters, so it can never drift from them", async () => {
    const dummy = await dummyHash();
    expect(dummy).toMatch(PHC_PATTERN);
    expect(dummy).toContain(`$m=${ARGON2_PARAMS.memory},t=${ARGON2_PARAMS.passes},p=${ARGON2_PARAMS.parallelism}$`);
    expect((await verifyPassword("anything", dummy)).needsRehash).toBe(false);
  });

  it("verifyAgainstDummy does the same expensive work as a real verification", async () => {
    const real = await hashPassword("real-password");
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
    const time = async (fn: () => Promise<unknown>) => {
      const started = performance.now();
      await fn();
      return performance.now() - started;
    };

    await verifyAgainstDummy("warm up"); // build the dummy and warm the thread pool
    const realTimes: number[] = [];
    const dummyTimes: number[] = [];
    for (let i = 0; i < 5; i++) {
      realTimes.push(await time(() => verifyPassword("wrong-guess", real)));
      dummyTimes.push(await time(() => verifyAgainstDummy("wrong-guess")));
    }
    // A skipped hash would be ~2 ms against ~20 ms. Allow generous slack so a busy machine can't flake it.
    const ratio = median(dummyTimes) / median(realTimes);
    expect(ratio).toBeGreaterThan(0.4);
    expect(ratio).toBeLessThan(2.5);
  });
});
