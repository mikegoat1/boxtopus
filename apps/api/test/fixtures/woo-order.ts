/**
 * HAND-WRITTEN from the WooCommerce REST v3 order schema (Woo trunk 11.3.2), NOT a captured live payload.
 * Replace with a recorded body once a real Woo test store exists (see docs). Money fields are strings; `status`
 * has no "wc-" prefix; GMT dates have no timezone suffix.
 */
export function wooOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 727,
    number: "727",
    status: "processing",
    currency: "USD",
    date_created_gmt: "2026-12-14T10:00:00",
    date_modified_gmt: "2026-12-14T10:05:00",
    discount_total: "5.00",
    shipping_total: "10.00",
    total_tax: "8.25",
    total: "103.25",
    customer_id: 42,
    billing: {
      first_name: "Ada",
      last_name: "Lovelace",
      email: "Ada.Lovelace@Example.test",
      phone: "555-0100",
      address_1: "1 Analytical Way",
      city: "London",
      postcode: "N1",
      country: "GB",
    },
    shipping: { first_name: "Ada", last_name: "Lovelace", address_1: "1 Analytical Way", city: "London", postcode: "N1", country: "GB" },
    line_items: [
      { id: 11, name: "Widget", sku: "W-1", quantity: 2, price: 20, subtotal: "40.00", total: "38.00" },
      { id: 12, name: "Gadget", sku: "", quantity: 1, price: 50, subtotal: "50.00", total: "47.00" },
    ],
    ...overrides,
  };
}
