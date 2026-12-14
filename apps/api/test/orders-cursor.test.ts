import { describe, expect, it } from "vitest";
import { decodeCursor, encodeCursor } from "../src/modules/orders/cursor.js";

const ID = "01a2758c-c0f5-76c7-867a-616223f17561";

describe("pagination cursor", () => {
  it("round-trips a position exactly, down to the millisecond", () => {
    const placedAt = new Date("2026-11-30T23:52:03.059Z");
    const decoded = decodeCursor(encodeCursor({ placedAt, id: ID }));
    expect(decoded?.id).toBe(ID);
    expect(decoded?.placedAt.getTime()).toBe(placedAt.getTime());
  });

  it("is URL-safe (no +, /, = or spaces to mangle in a query string)", () => {
    const c = encodeCursor({ placedAt: new Date("2026-01-01T00:00:00.001Z"), id: ID });
    expect(c).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("rejects everything that is not a cursor we made (returns null, never throws)", () => {
    const good = encodeCursor({ placedAt: new Date("2026-01-01T00:00:00Z"), id: ID });
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    const bad = [
      "",
      "not-base64!!",
      "AAAA",
      good + "x", // extra characters appended
      " " + good,
      b64("a string"),
      b64([]),
      b64({}),
      b64({ t: 1 }),
      b64({ t: "1", i: ID }),
      b64({ t: 1.5, i: ID }),
      b64({ t: -1, i: ID }),
      b64({ t: 1e20, i: ID }),
      b64({ t: 1, i: "not-a-uuid" }),
      b64({ t: 1, i: ID, extra: true }), // unknown keys are refused
      "e".repeat(500), // absurdly long
    ];
    for (const value of bad) expect(decodeCursor(value), value.slice(0, 40)).toBeNull();
  });
});
