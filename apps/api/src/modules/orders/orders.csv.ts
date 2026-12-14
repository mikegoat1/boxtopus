import type { Position } from "./cursor.js";
import type { OrderPage, OrderRow } from "./orders.repo.js";

/** How many orders are read from the database per round trip while streaming. */
export const CSV_PAGE_SIZE = 1000;

const BOM = "﻿"; // lets Excel recognise UTF-8, so "Müller" does not turn into "MÃ¼ller"
const EOL = "\r\n"; // RFC 4180

export const CSV_HEADER = [
  "number",
  "placed_at",
  "status",
  "customer_name",
  "customer_email",
  "currency",
  "subtotal",
  "discount",
  "shipping",
  "tax",
  "total",
  "shipped_at",
] as const;

/**
 * CSV INJECTION: a cell that starts with = + - @ TAB or CR is run as a formula by Excel, Sheets and
 * LibreOffice. A customer who types `=HYPERLINK("http://evil.example","click")` as their name would get that
 * executed on the machine of whoever opens the export. Prefixing an apostrophe makes the spreadsheet treat the
 * cell as plain text. Applied to every cell a customer (or an order number from the shop) controls.
 */
const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;

function quoteIfNeeded(cell: string): string {
  return NEEDS_QUOTES.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}

/** One cell of free text from outside: formula guard, then RFC 4180 quoting. */
export function csvText(value: string | null): string {
  if (value === null || value === "") return "";
  return quoteIfNeeded(FORMULA_START.test(value) ? `'${value}` : value);
}

/** One cell we generated ourselves (a timestamp, an enum, an amount): no formula guard, so "-12.34" stays a number. */
export function csvRaw(value: string): string {
  return quoteIfNeeded(value);
}

const digitsCache = new Map<string, number>();

function fractionDigits(currency: string): number {
  let digits = digitsCache.get(currency);
  if (digits === undefined) {
    try {
      digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
    } catch {
      digits = 2; // not a valid ISO 4217 code: assume cents
    }
    digitsCache.set(currency, digits);
  }
  return digits;
}

/** Exact decimal text from an integer count of minor units (cents). Integer arithmetic only: no floats, no rounding. */
export function formatMinorUnits(minor: number, currency: string): string {
  const digits = fractionDigits(currency);
  const sign = minor < 0 ? "-" : "";
  const abs = String(Math.abs(minor));
  if (digits === 0) return `${sign}${abs}`;
  const padded = abs.padStart(digits + 1, "0");
  return `${sign}${padded.slice(0, -digits)}.${padded.slice(-digits)}`;
}

function orderLine(o: OrderRow): string {
  const money = (cents: number) => csvRaw(formatMinorUnits(cents, o.currency));
  return (
    [
      csvText(o.number),
      csvRaw(o.placedAt.toISOString()),
      csvRaw(o.status),
      csvText(o.billingName),
      csvText(o.billingEmail),
      csvRaw(o.currency),
      money(o.subtotalCents),
      money(o.discountCents),
      money(o.shippingCents),
      money(o.taxCents),
      money(o.totalCents),
      o.shippedAt ? csvRaw(o.shippedAt.toISOString()) : "",
    ].join(",") + EOL
  );
}

/**
 * The whole file as a lazy sequence of chunks: the BOM and header, then one chunk per database page.
 * Nothing is fetched until the consumer asks for the next chunk, so a slow download slows the reading
 * down (backpressure), and when the consumer goes away the generator is closed and no further page is read.
 * Memory use is one page, however many orders there are.
 */
export async function* orderCsvChunks(
  first: OrderPage,
  fetchNext: (after: Position) => Promise<OrderPage>,
): AsyncGenerator<string> {
  yield BOM + CSV_HEADER.join(",") + EOL;
  let page = first;
  for (;;) {
    if (page.rows.length > 0) yield page.rows.map(orderLine).join("");
    if (!page.next) return;
    page = await fetchNext(page.next);
  }
}
