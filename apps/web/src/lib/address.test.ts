import { describe, expect, it } from "vitest";
import { formatAddress } from "./address";

describe("formatAddress turns a shop-supplied shipping address into display lines", () => {
  it("lays out a full WooCommerce address the way a parcel label reads", () => {
    expect(
      formatAddress({
        first_name: "Ada",
        last_name: "Lovelace",
        company: "Analytical Engines Ltd",
        address_1: "1 Analytical Way",
        address_2: "Unit 4",
        city: "London",
        state: "LDN",
        postcode: "N1 9GU",
        country: "GB",
      }),
    ).toEqual(["Ada Lovelace", "Analytical Engines Ltd", "1 Analytical Way", "Unit 4", "London, LDN N1 9GU", "GB"]);
  });

  it("also reads the seed data's shape (name, line1, line2), so demo orders show an address too", () => {
    expect(formatAddress({ name: "Ada Lovelace", line1: "1 Analytical Way", line2: "Unit 4", city: "London", state: "LDN", postcode: "N1", country: "GB" })).toEqual([
      "Ada Lovelace",
      "1 Analytical Way",
      "Unit 4",
      "London, LDN N1",
      "GB",
    ]);
  });

  it("skips blank and missing parts instead of printing gaps", () => {
    expect(formatAddress({ first_name: "Ada", last_name: "", address_1: "1 Analytical Way", address_2: "  ", city: "London", postcode: "N1", country: "GB" })).toEqual([
      "Ada",
      "1 Analytical Way",
      "London N1",
      "GB",
    ]);
  });

  it("handles a city with no state or postcode, and a state or postcode with no city", () => {
    expect(formatAddress({ city: "London" })).toEqual(["London"]);
    expect(formatAddress({ state: "CA", postcode: "94105" })).toEqual(["CA 94105"]);
    expect(formatAddress({ postcode: "94105" })).toEqual(["94105"]);
  });

  it("returns null when there is nothing to show", () => {
    expect(formatAddress(null)).toBeNull();
    expect(formatAddress(undefined)).toBeNull();
    expect(formatAddress({})).toBeNull();
    expect(formatAddress({ first_name: " ", city: "" })).toBeNull();
  });

  it("returns null for JSON that is not an address object, rather than throwing", () => {
    expect(formatAddress("1 Analytical Way")).toBeNull();
    expect(formatAddress(42)).toBeNull();
    expect(formatAddress(["London"])).toBeNull();
  });

  it("ignores fields that are not strings and fields we do not know", () => {
    expect(formatAddress({ first_name: 7, city: { x: 1 }, address_1: "1 Way", coupon: "SECRET", meta_data: ["x"] })).toEqual(["1 Way"]);
  });

  it("trims whitespace and caps a very long value so one bad field cannot blow up the pane", () => {
    expect(formatAddress({ address_1: "  1 Way  " })).toEqual(["1 Way"]);
    const lines = formatAddress({ address_1: "x".repeat(5000) });
    expect(lines).not.toBeNull();
    expect(lines![0]!.length).toBeLessThanOrEqual(200);
  });

  it("keeps markup as plain text (React escapes it; we never build HTML)", () => {
    expect(formatAddress({ address_1: "<img src=x onerror=alert(1)>" })).toEqual(["<img src=x onerror=alert(1)>"]);
  });
});
