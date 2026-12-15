import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Encryption for the per-store WooCommerce secrets (webhook signing secret, REST consumer key and secret).
 *
 * AES-256-GCM: confidentiality plus tamper detection. The `context` (e.g. "<storeId>:webhook") is bound in as
 * additional authenticated data, so a ciphertext copied onto another store or another column will not decrypt.
 * Stored form: `v1:<iv>:<tag>:<ciphertext>` (base64). The `v1` lets us rotate the scheme later.
 */
const VERSION = "v1";
const KEY_BYTES = 32;
const IV_BYTES = 12; // the size GCM is designed for

export function parseEncryptionKey(base64: string): Buffer {
  const key = Buffer.from(base64, "base64");
  if (key.length !== KEY_BYTES) {
    throw new Error(`SECRETS_ENCRYPTION_KEY must be exactly ${KEY_BYTES} bytes of base64 (try: openssl rand -base64 32)`);
  }
  return key;
}

export function encryptSecret(plaintext: string, key: Buffer, context: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), ciphertext.toString("base64")].join(":");
}

export function decryptSecret(token: string, key: Buffer, context: string): string {
  const [version, iv, tag, ciphertext, ...rest] = token.split(":");
  if (version !== VERSION || !iv || !tag || ciphertext === undefined || rest.length > 0) {
    throw new Error("could not decrypt secret: unrecognized format");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
    decipher.setAAD(Buffer.from(context, "utf8"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64")), decipher.final()]).toString("utf8");
  } catch {
    // Deliberately generic: never echo the token or any detail that helps an attacker.
    throw new Error("could not decrypt secret: wrong key, wrong context, or tampered value");
  }
}
