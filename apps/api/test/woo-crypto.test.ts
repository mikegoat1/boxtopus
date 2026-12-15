import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, parseEncryptionKey } from "../src/modules/woo/crypto.js";

const key = randomBytes(32);

describe("parseEncryptionKey", () => {
  it("accepts exactly 32 bytes of base64 and rejects everything else, loudly", () => {
    expect(parseEncryptionKey(key.toString("base64"))).toHaveLength(32);
    for (const bad of ["", "short", randomBytes(16).toString("base64"), randomBytes(33).toString("base64")]) {
      expect(() => parseEncryptionKey(bad), bad).toThrow(/32 bytes/);
    }
  });
});

describe("encryptSecret / decryptSecret (AES-256-GCM)", () => {
  it("round-trips, including unicode and long values", () => {
    for (const secret of ["ck_abc123", "päss wörd ✓", "x".repeat(5000)]) {
      expect(decryptSecret(encryptSecret(secret, key, "store-1:webhook"), key, "store-1:webhook")).toBe(secret);
    }
  });

  it("never stores the plaintext and uses a fresh IV, so equal secrets encrypt differently", () => {
    const a = encryptSecret("same-secret", key, "ctx");
    const b = encryptSecret("same-secret", key, "ctx");
    expect(a).not.toBe(b);
    expect(a).not.toContain("same-secret");
    expect(a.startsWith("v1:")).toBe(true);
  });

  it("refuses a wrong key, a tampered value, and a malformed value", () => {
    const token = encryptSecret("s3cret", key, "ctx");
    expect(() => decryptSecret(token, randomBytes(32), "ctx")).toThrow();
    const parts = token.split(":");
    parts[3] = Buffer.from("tampered").toString("base64");
    expect(() => decryptSecret(parts.join(":"), key, "ctx")).toThrow();
    for (const bad of ["", "v1:a:b", "v2:a:b:c", "not a token"]) expect(() => decryptSecret(bad, key, "ctx"), bad).toThrow();
  });

  it("binds the value to its context: a ciphertext copied to another store or column does not decrypt", () => {
    const token = encryptSecret("store-a-secret", key, "store-a:webhook");
    expect(() => decryptSecret(token, key, "store-b:webhook")).toThrow();
    expect(() => decryptSecret(token, key, "store-a:consumer-key")).toThrow();
  });

  it("never puts the secret in an error message", () => {
    const token = encryptSecret("super-secret-value", key, "ctx");
    try {
      decryptSecret(token, randomBytes(32), "ctx");
    } catch (error) {
      expect(String(error)).not.toContain("super-secret-value");
    }
  });
});
