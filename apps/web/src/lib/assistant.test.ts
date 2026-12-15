import { describe, expect, it } from "vitest";
import { cleanOrderNumber, describeAiFailure, pickOrder } from "./assistant";

const orders = [
  { id: "id-1", number: "1001" },
  { id: "id-2", number: "10010" },
  { id: "id-3", number: "A-77" },
];

describe("cleanOrderNumber", () => {
  it("drops a leading # and surrounding space", () => {
    expect(cleanOrderNumber("  #1001 ")).toBe("1001");
    expect(cleanOrderNumber("A-77")).toBe("A-77");
    expect(cleanOrderNumber("   ")).toBe("");
  });
});

describe("pickOrder", () => {
  it("takes only an exact order number, never a prefix match the search also returned", () => {
    expect(pickOrder(orders, "1001")?.id).toBe("id-1");
    expect(pickOrder(orders, "#10010")?.id).toBe("id-2");
    expect(pickOrder(orders, "a-77")?.id).toBe("id-3");
  });
  it("is null when nothing matches exactly", () => {
    expect(pickOrder(orders, "100")).toBeNull();
    expect(pickOrder([], "1001")).toBeNull();
    expect(pickOrder(orders, "")).toBeNull();
  });
});

describe("describeAiFailure", () => {
  it("sends a locked store to billing", () => {
    expect(describeAiFailure(402)).toMatchObject({ kind: "subscription" });
  });
  it("explains each failure in plain words", () => {
    expect(describeAiFailure(404).message).toMatch(/not set up|not found/i);
    expect(describeAiFailure(429).message).toMatch(/too many|minute/i);
    expect(describeAiFailure(502).message).toMatch(/unavailable/i);
    expect(describeAiFailure(500).message).toMatch(/went wrong|try again/i);
  });
});
