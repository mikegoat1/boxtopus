import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * WooCommerce signs the exact raw request body: base64(HMAC-SHA256(body, webhook secret)), sent in
 * X-WC-Webhook-Signature (verified against WooCommerce's own source, class-wc-webhook.php).
 * Compare in constant time, and only after checking lengths (timingSafeEqual throws on unequal lengths).
 */
export function verifySignature(rawBody: Buffer, signature: string, secret: string): boolean {
  // Compare the canonical base64 TEXT, not decoded bytes: Node's base64 decoder is lenient (it ignores junk after
  // the padding), which would let "<valid signature>=A" through.
  const expected = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("base64"));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Idempotency key for a delivery. X-WC-Webhook-Delivery-ID is NOT usable: Woo generates a fresh random id for every
 * delivery attempt. Hashing topic + body means a redelivery of the same event collapses to one row, and
 * prefixing the store keeps stores from colliding.
 */
export function dedupeKey(storeId: string, topic: string, rawBody: Buffer): string {
  return `${storeId}:${createHash("sha256").update(topic).update(":").update(rawBody).digest("hex")}`;
}
