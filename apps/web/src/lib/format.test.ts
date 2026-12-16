import { describe, expect, it } from "vitest";
import { formatDateTime, formatMoney, formatTime, groupByDay, orderHref, ordersQuery } from "./format";

describe("formatMoney (display only: the API sends exact integer cents)", () => {
  it("formats by the order's own currency", () => {
    expect(formatMoney(2599, "USD")).toBe("$25.99");
    expect(formatMoney(99, "EUR")).toBe("€0.99");
    expect(formatMoney(5, "USD")).toBe("$0.05");
    expect(formatMoney(0, "USD")).toBe("$0.00");
  });

  it("respects currencies with no decimals (a yen is not 15.00)", () => {
    expect(formatMoney(1500, "JPY")).toBe("¥1,500");
  });

  it("shows refunds as negative and never crashes on an unknown currency code", () => {
    expect(formatMoney(-1234, "USD")).toBe("-$12.34");
    expect(formatMoney(1234, "ZZZ")).toMatch(/12\.34/);
  });
});

describe("formatDateTime shows the store's local time, not the browser's or UTC", () => {
  it("converts an instant into the store's timezone", () => {
    // 07:30 UTC on Nov 2 is 11:30 PM on Nov 1 in Los Angeles (PST).
    expect(formatDateTime("2026-11-02T07:30:00.000Z", "America/Los_Angeles")).toMatch(/Nov 1, 2026, 11:30\s?PM/);
    expect(formatDateTime("2026-11-02T07:30:00.000Z", "UTC")).toMatch(/Nov 2, 2026, 7:30\s?AM/);
    expect(formatDateTime("2026-11-02T07:30:00.000Z", "Asia/Kolkata")).toMatch(/Nov 2, 2026, 1:00\s?PM/);
  });

  it("falls back to UTC for an invalid zone instead of throwing", () => {
    expect(formatDateTime("2026-11-02T07:30:00.000Z", "Not/AZone")).toMatch(/Nov 2, 2026, 7:30\s?AM/);
  });
});

describe("ordersQuery builds the API query from the page's URL, keeping only what we understand", () => {
  it("keeps q, status (one or many), from, to, and an optional cursor, in a stable order", () => {
    const q = ordersQuery({ to: "2026-11-30", q: "grace", status: ["SHIPPED", "PENDING"], from: "2026-11-01" }, "abc123");
    expect(q.toString()).toBe("q=grace&status=SHIPPED&status=PENDING&from=2026-11-01&to=2026-11-30&cursor=abc123");
  });

  it("accepts a single status string, trims, and drops blanks", () => {
    expect(ordersQuery({ q: "  ada  ", status: "SHIPPED", from: "", to: "  " }).toString()).toBe("q=ada&status=SHIPPED");
    expect(ordersQuery({}).toString()).toBe("");
  });

  it("drops anything unexpected, so a crafted URL cannot inject parameters (storeId, limit, ...)", () => {
    const q = ordersQuery({ storeId: "other", limit: "9999", cursor: "forged", q: "ok", evil: ["a", "b"] });
    expect(q.toString()).toBe("q=ok"); // `cursor` is only ever passed explicitly, never taken from the URL here
  });

  it("encodes special characters", () => {
    expect(ordersQuery({ q: "a&b=c d" }).toString()).toBe("q=a%26b%3Dc+d");
  });
});

describe("orderHref links a list row to its detail pane, keeping the filters", () => {
  it("adds order=<id> to the filters and drops the cursor-free base cleanly", () => {
    expect(orderHref("/stores/s1/orders", new URLSearchParams("q=ada&status=SHIPPED"), "o9")).toBe("/stores/s1/orders?q=ada&status=SHIPPED&order=o9");
    expect(orderHref("/stores/s1/orders", new URLSearchParams(), "o9")).toBe("/stores/s1/orders?order=o9");
  });

  it("keeps the current page cursor so the list does not jump when a row is opened", () => {
    expect(orderHref("/stores/s1/orders", new URLSearchParams("q=ada"), "o9", "cur1")).toBe("/stores/s1/orders?q=ada&cursor=cur1&order=o9");
  });

  it("encodes the id, so a crafted id cannot add parameters", () => {
    expect(orderHref("/stores/s1/orders", new URLSearchParams(), "a&b=c")).toBe("/stores/s1/orders?order=a%26b%3Dc");
  });
});

describe("formatTime shows the store's local time of day", () => {
  it("uses the store's timezone, not UTC", () => {
    expect(formatTime("2026-11-30T23:11:00Z", "America/New_York")).toBe("6:11 PM");
    expect(formatTime("2026-11-30T23:11:00Z", "Asia/Tokyo")).toBe("8:11 AM");
  });

  it("falls back to UTC for a timezone it does not know instead of throwing", () => {
    expect(formatTime("2026-11-30T23:11:00Z", "Not/AZone")).toBe("11:11 PM");
  });
});

describe("groupByDay splits a newest-first list into the store's own calendar days", () => {
  const NOW = "2026-12-01T15:00:00Z"; // 10:00 on Dec 1 in New York
  const at = (iso: string, id = iso) => ({ id, placedAt: iso });

  it("keeps the order, and starts a new group when the store's day changes", () => {
    const orders = [at("2026-12-01T14:00:00Z", "a"), at("2026-12-01T05:10:00Z", "b"), at("2026-12-01T03:30:00Z", "c"), at("2026-11-30T20:00:00Z", "d")];
    const groups = groupByDay(orders, "America/New_York", NOW);
    // 05:10Z is 00:10 on Dec 1 in New York, 03:30Z is 22:30 on Nov 30: the day boundary is the STORE's midnight, not UTC's.
    expect(groups.map((g) => g.orders.map((o) => o.id))).toEqual([["a", "b"], ["c", "d"]]);
  });

  it("labels today and yesterday, then shows the weekday and date", () => {
    const groups = groupByDay([at("2026-12-01T14:00:00Z"), at("2026-11-30T20:00:00Z"), at("2026-11-29T20:00:00Z")], "America/New_York", NOW);
    expect(groups.map((g) => g.label)).toEqual(["Today", "Yesterday", "Sun, Nov 29"]);
  });

  it("adds the year only when it is not the current year", () => {
    const groups = groupByDay([at("2026-01-05T20:00:00Z"), at("2025-12-31T20:00:00Z")], "America/New_York", NOW);
    expect(groups.map((g) => g.label)).toEqual(["Mon, Jan 5", "Wed, Dec 31, 2025"]);
  });

  it("gives each group a stable key, and handles an empty list", () => {
    expect(groupByDay([at("2026-11-30T20:00:00Z")], "America/New_York", NOW)[0]?.key).toBe("2026-11-30");
    expect(groupByDay([], "America/New_York", NOW)).toEqual([]);
  });

  it("does not throw for an unknown timezone", () => {
    expect(groupByDay([at("2026-11-30T20:00:00Z")], "Not/AZone", NOW)).toHaveLength(1);
  });
});
