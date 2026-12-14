import { describe, expect, it } from "vitest";
import { parseBoundary, resolveRange } from "../src/modules/orders/dates.js";

const iso = (d: Date | undefined) => d?.toISOString();

describe("order date filters use the STORE's timezone, not the server's or UTC", () => {
  const LA = "America/Los_Angeles";

  it("a date-only `from` is the start of that local day; a date-only `to` includes the whole day", () => {
    const r = resolveRange({ from: "2026-12-01", to: "2026-12-01" }, LA); // PST, UTC-8
    expect(iso(r.gte)).toBe("2026-12-01T08:00:00.000Z");
    expect(iso(r.lt)).toBe("2026-12-02T08:00:00.000Z");
  });

  it("handles the 25-hour day when daylight saving ends (never `+24h`)", () => {
    const r = resolveRange({ from: "2026-11-01", to: "2026-11-01" }, LA);
    expect(iso(r.gte)).toBe("2026-11-01T07:00:00.000Z"); // midnight is still PDT (UTC-7)
    expect(iso(r.lt)).toBe("2026-11-02T08:00:00.000Z"); // next midnight is PST (UTC-8)
    expect((r.lt!.getTime() - r.gte!.getTime()) / 3_600_000).toBe(25);
  });

  it("handles the 23-hour day when daylight saving starts", () => {
    const r = resolveRange({ from: "2026-03-08", to: "2026-03-08" }, LA);
    expect((r.lt!.getTime() - r.gte!.getTime()) / 3_600_000).toBe(23);
  });

  it("works for zones east of UTC and with half-hour offsets", () => {
    expect(iso(resolveRange({ from: "2026-12-01" }, "Asia/Kolkata").gte)).toBe("2026-11-30T18:30:00.000Z"); // UTC+5:30
    expect(iso(resolveRange({ from: "2026-12-01" }, "Pacific/Auckland").gte)).toBe("2026-11-30T11:00:00.000Z"); // UTC+13
    expect(iso(resolveRange({ from: "2026-12-01" }, "UTC").gte)).toBe("2026-12-01T00:00:00.000Z");
  });

  it("uses full instants exactly as given: `from` inclusive, `to` exclusive", () => {
    const r = resolveRange({ from: "2026-11-01T12:00:00Z", to: "2026-11-01T12:00:00-05:00" }, LA);
    expect(iso(r.gte)).toBe("2026-11-01T12:00:00.000Z");
    expect(iso(r.lt)).toBe("2026-11-01T17:00:00.000Z");
  });

  it("leaves a side open when it is not given", () => {
    expect(resolveRange({}, LA)).toEqual({});
    expect(resolveRange({ to: "2026-12-01" }, LA).gte).toBeUndefined();
    expect(resolveRange({ from: "2026-12-01" }, LA).lt).toBeUndefined();
  });
});

describe("parseBoundary rejects anything ambiguous or impossible", () => {
  it("accepts a real date and an instant that carries an offset", () => {
    expect(parseBoundary("2026-12-01")?.kind).toBe("day");
    expect(parseBoundary("2026-12-01T10:00:00Z")?.kind).toBe("instant");
    expect(parseBoundary("2026-12-01T10:00:00+05:30")?.kind).toBe("instant");
  });

  it("rejects impossible dates instead of silently clamping them (Feb 30 must NOT become Feb 28)", () => {
    for (const bad of ["2026-02-30", "2026-13-01", "2026-00-10", "2026-04-31"]) {
      expect(parseBoundary(bad), bad).toBeNull();
    }
  });

  it("rejects a time with no offset (whose timezone would be a guess), and plain garbage", () => {
    for (const bad of ["2026-12-01T10:00:00", "2026-12-01 10:00", "12/01/2026", "tomorrow", "", "2026-12", "20261201", "1796000000"]) {
      expect(parseBoundary(bad), bad).toBeNull();
    }
  });
});
