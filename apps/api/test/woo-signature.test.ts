import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { dedupeKey, verifySignature } from "../src/modules/woo/signature.js";

const sign = (body: string, secret: string) => createHmac("sha256", secret).update(body).digest("base64");

describe("verifySignature (base64 HMAC-SHA256 of the raw body)", () => {
  const body = '{"id":727,"status":"processing"}';
  it("accepts the right signature", () => {
    expect(verifySignature(Buffer.from(body), sign(body, "s3cret"), "s3cret")).toBe(true);
  });
  it("rejects a wrong secret, a tampered body, and garbage, without throwing on length mismatch", () => {
    expect(verifySignature(Buffer.from(body), sign(body, "other"), "s3cret")).toBe(false);
    expect(verifySignature(Buffer.from(body + " "), sign(body, "s3cret"), "s3cret")).toBe(false);
    for (const bad of ["", "x", "AAAA", sign(body, "s3cret").slice(0, -2), sign(body, "s3cret") + "A"]) {
      expect(verifySignature(Buffer.from(body), bad, "s3cret"), bad).toBe(false);
    }
  });
  it("signs the exact bytes: re-serialized JSON does not verify", () => {
    const reserialized = JSON.stringify(JSON.parse(body), null, 1);
    expect(verifySignature(Buffer.from(reserialized), sign(body, "s3cret"), "s3cret")).toBe(false);
  });
});

describe("dedupeKey", () => {
  it("is storeId + sha256(topic:rawBody): stable for the same event, different otherwise", () => {
    const a = dedupeKey("store-1", "order.updated", Buffer.from("{}"));
    expect(a).toMatch(/^store-1:[0-9a-f]{64}$/);
    expect(dedupeKey("store-1", "order.updated", Buffer.from("{}"))).toBe(a);
    expect(dedupeKey("store-2", "order.updated", Buffer.from("{}"))).not.toBe(a);
    expect(dedupeKey("store-1", "order.created", Buffer.from("{}"))).not.toBe(a);
    expect(dedupeKey("store-1", "order.updated", Buffer.from('{"a":1}'))).not.toBe(a);
  });
});
