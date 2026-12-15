import { describe, expect, it } from "vitest";
import { decimalToMinor } from "../src/modules/woo/money.js";
import { mapStatus, parseWooOrder } from "../src/modules/woo/mapper.js";
import { wooOrder } from "./fixtures/woo-order.js";

describe("decimalToMinor: exact money from Woo's decimal strings (no floats)", () => {
  it("converts using the currency's own decimals", () => {
    expect(decimalToMinor("103.25", "USD")).toBe(10325);
    expect(decimalToMinor("0.10", "USD")).toBe(10);
    expect(decimalToMinor("19.99", "USD")).toBe(1999);
    expect(decimalToMinor("1000", "JPY")).toBe(1000); // 0 decimals
    expect(decimalToMinor("1.234", "KWD")).toBe(1234); // 3 decimals
    expect(decimalToMinor("", "USD")).toBe(0); // Woo sends "" for unset amounts
    expect(decimalToMinor("-5.00", "USD")).toBe(-500);
  });

  it("is exact where floats are not (0.1 + 0.2 style traps)", () => {
    expect(decimalToMinor("1.15", "USD")).toBe(115); // 1.15 * 100 === 114.99999999999999 in JS
    expect(decimalToMinor("4.35", "USD")).toBe(435); // 4.35 * 100 === 434.99999999999994
  });

  it("rounds extra precision half-up and rejects junk", () => {
    expect(decimalToMinor("1.005", "USD")).toBe(101);
    expect(decimalToMinor("1.004", "USD")).toBe(100);
    for (const bad of ["abc", "1,50", "1.2.3", "NaN", "1e3", " "]) expect(() => decimalToMinor(bad, "USD"), bad).toThrow(/money/i);
  });
});

describe("mapStatus", () => {
  it("maps Woo's default statuses, with or without the wc- prefix", () => {
    const cases: [string, string][] = [
      ["pending", "PENDING"],
      ["processing", "PROCESSING"],
      ["on-hold", "ON_HOLD"],
      ["completed", "COMPLETED"],
      ["cancelled", "CANCELLED"],
      ["refunded", "REFUNDED"],
      ["failed", "FAILED"],
      ["wc-completed", "COMPLETED"],
    ];
    for (const [woo, ours] of cases) expect(mapStatus(woo)).toMatchObject({ status: ours });
  });

  it("maps a custom 'shipped' status, keeps other custom statuses as PROCESSING with the raw value", () => {
    expect(mapStatus("shipped")).toMatchObject({ status: "SHIPPED", externalStatus: "shipped" });
    expect(mapStatus("wc-awaiting-shipment")).toEqual({ status: "PROCESSING", externalStatus: "awaiting-shipment" });
  });

  it("flags draft and trash statuses as not importable", () => {
    for (const s of ["auto-draft", "checkout-draft", "trash", "wc-checkout-draft"]) expect(mapStatus(s)).toEqual({ ignore: true }), s;
  });
});

describe("parseWooOrder", () => {
  it("maps a full order", () => {
    const parsed = parseWooOrder(wooOrder());
    if ("ignored" in parsed) throw new Error("should not be ignored");
    expect(parsed.order).toMatchObject({
      externalId: "727",
      number: "727",
      status: "PROCESSING",
      externalStatus: null,
      currency: "USD",
      discountCents: 500,
      shippingCents: 1000,
      taxCents: 825,
      totalCents: 10325,
      billingName: "Ada Lovelace",
      billingEmail: "ada.lovelace@example.test", // lowercased: the DB has a CHECK
    });
    // invariant the app relies on: total = subtotal - discount + shipping + tax
    const o = parsed.order;
    expect(o.totalCents).toBe(o.subtotalCents - o.discountCents + o.shippingCents + o.taxCents);
    expect(o.placedAt.toISOString()).toBe("2026-12-14T10:00:00.000Z"); // GMT string without suffix is UTC
    expect(o.externalUpdatedAt.toISOString()).toBe("2026-12-14T10:05:00.000Z");
    expect(parsed.items).toEqual([
      { externalId: "11", sku: "W-1", name: "Widget", quantity: 2, unitPriceCents: 2000, totalCents: 3800 },
      { externalId: "12", sku: null, name: "Gadget", quantity: 1, unitPriceCents: 5000, totalCents: 4700 },
    ]);
    expect(parsed.customer).toEqual({ externalId: "42", email: "ada.lovelace@example.test", firstName: "Ada", lastName: "Lovelace", phone: "555-0100" });
  });

  it("treats customer_id 0 as a guest and tolerates a missing email", () => {
    const guest = parseWooOrder(wooOrder({ customer_id: 0 }));
    if ("ignored" in guest) throw new Error("ignored");
    expect(guest.customer?.externalId).toBeNull();

    const none = parseWooOrder(wooOrder({ customer_id: 0, billing: { first_name: "", last_name: "", email: "" } }));
    if ("ignored" in none) throw new Error("ignored");
    expect(none.customer).toBeNull();
    expect(none.order.billingEmail).toBeNull();
    expect(none.order.billingName).toBeNull();
  });

  it("returns ignored for draft statuses and throws a clear error for a malformed payload", () => {
    expect(parseWooOrder(wooOrder({ status: "checkout-draft" }))).toEqual({ ignored: "draft or trashed order" });
    expect(() => parseWooOrder({ id: 1 })).toThrow(/invalid woocommerce order/i);
    expect(() => parseWooOrder(wooOrder({ total: "abc" }))).toThrow(/money/i);
  });

  it("keeps the raw status for unmapped statuses", () => {
    const parsed = parseWooOrder(wooOrder({ status: "awaiting-shipment" }));
    if ("ignored" in parsed) throw new Error("ignored");
    expect(parsed.order).toMatchObject({ status: "PROCESSING", externalStatus: "awaiting-shipment" });
  });
});
