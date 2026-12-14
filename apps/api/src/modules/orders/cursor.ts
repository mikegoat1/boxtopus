import { z } from "zod";

/**
 * Keyset pagination cursor: "continue AFTER the order placed at `t` (epoch ms) with id `i`".
 * Opaque to clients (base64url JSON), but NOT a secret and NOT trusted: it is validated strictly, and it only
 * ever positions a query that is already restricted to the caller's store, so a forged cursor can at worst
 * change where in their OWN data they start.
 */
export interface Position {
  placedAt: Date;
  id: string;
}

const CursorSchema = z
  .object({
    t: z.number().int().min(0).max(4_102_444_800_000), // up to the year 2100
    i: z.uuid(),
  })
  .strict(); // unknown keys are refused

const MAX_LENGTH = 200;

export function encodeCursor(position: Position): string {
  return Buffer.from(JSON.stringify({ t: position.placedAt.getTime(), i: position.id })).toString("base64url");
}

/** Returns the position, or null for anything that is not exactly a cursor we produced. Never throws. */
export function decodeCursor(raw: string): Position | null {
  if (raw.length === 0 || raw.length > MAX_LENGTH) return null;
  try {
    const bytes = Buffer.from(raw, "base64url");
    // Buffer.from() silently skips invalid characters; insist on the canonical encoding.
    if (bytes.toString("base64url") !== raw) return null;
    const parsed = CursorSchema.safeParse(JSON.parse(bytes.toString("utf8")));
    return parsed.success ? { placedAt: new Date(parsed.data.t), id: parsed.data.i } : null;
  } catch {
    return null;
  }
}
