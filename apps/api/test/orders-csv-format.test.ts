import { describe, expect, it } from "vitest";
import { csvRaw, csvText, formatMinorUnits } from "../src/modules/orders/orders.csv.js";

describe("csvText: one text cell, safe to open in a spreadsheet", () => {
  it("leaves ordinary text alone and renders null/empty as an empty cell", () => {
    expect(csvText("Ada Lovelace")).toBe("Ada Lovelace");
    expect(csvText("a=b")).toBe("a=b"); // = only matters at the START of a cell
    expect(csvText(null)).toBe("");
    expect(csvText("")).toBe("");
  });

  it("quotes cells containing a comma, quote, or line break, doubling inner quotes (RFC 4180)", () => {
    expect(csvText("Smith, John")).toBe('"Smith, John"');
    expect(csvText('say "hi"')).toBe('"say ""hi"""');
    expect(csvText("line1\nline2")).toBe('"line1\nline2"');
    expect(csvText("line1\r\nline2")).toBe('"line1\r\nline2"');
  });

  it("neutralizes spreadsheet formulas: a cell starting with = + - @ TAB or CR gets a leading apostrophe", () => {
    expect(csvText("=HYPERLINK(\"http://evil.example\",\"click\")")).toBe('"\'=HYPERLINK(""http://evil.example"",""click"")"');
    expect(csvText("+1+1")).toBe("'+1+1");
    expect(csvText("-2+3")).toBe("'-2+3");
    expect(csvText("@SUM(A1:A9)")).toBe("'@SUM(A1:A9)");
    expect(csvText("\tcmd")).toBe("'\tcmd");
    expect(csvText("\rcmd")).toBe("\"'\rcmd\"");
  });

  it("does NOT mangle text that merely contains those characters later, or names that look harmless", () => {
    expect(csvText("Anna-Lena")).toBe("Anna-Lena");
    expect(csvText("x+y")).toBe("x+y");
    expect(csvText("user@example.test")).toBe("user@example.test");
  });
});

describe("csvRaw: values we generate ourselves (dates, enums, money)", () => {
  it("is not given the formula guard, so negative amounts stay numbers", () => {
    expect(csvRaw("-12.34")).toBe("-12.34");
    expect(csvRaw("2026-11-01T07:00:00.000Z")).toBe("2026-11-01T07:00:00.000Z");
  });
});

describe("formatMinorUnits: exact money from integer cents, no floating point", () => {
  it("formats two-decimal currencies", () => {
    expect(formatMinorUnits(0, "USD")).toBe("0.00");
    expect(formatMinorUnits(5, "USD")).toBe("0.05");
    expect(formatMinorUnits(99, "EUR")).toBe("0.99");
    expect(formatMinorUnits(2500, "USD")).toBe("25.00");
    expect(formatMinorUnits(123_456_789, "USD")).toBe("1234567.89");
  });

  it("respects currencies with 0 or 3 decimals", () => {
    expect(formatMinorUnits(1500, "JPY")).toBe("1500");
    expect(formatMinorUnits(1500, "KWD")).toBe("1.500");
  });

  it("handles negatives (refunds) and falls back to 2 decimals for an unknown code", () => {
    expect(formatMinorUnits(-1234, "USD")).toBe("-12.34");
    expect(formatMinorUnits(-5, "USD")).toBe("-0.05");
    expect(formatMinorUnits(1234, "ZZZ")).toBe("12.34");
  });
});
