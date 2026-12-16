/** Display-only helpers. The API sends exact integer cents and UTC instants; these only make them readable. */

export function formatMoney(minor: number, currency: string, locale = "en-US"): string {
  try {
    const formatter = new Intl.NumberFormat(locale, { style: "currency", currency });
    const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    return formatter.format(minor / 10 ** digits);
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`;
  }
}

/** An instant shown in the STORE's timezone (an owner thinks in store time, not the browser's). */
export function formatDateTime(iso: string, timeZone: string, locale = "en-US"): string {
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat(locale, { timeZone, dateStyle: "medium", timeStyle: "short" }).format(date);
  } catch {
    return new Intl.DateTimeFormat(locale, { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" }).format(date);
  }
}

type SearchParams = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? (v[0] ?? "") : (v ?? "")).trim();
const many = (v: string | string[] | undefined): string[] =>
  (Array.isArray(v) ? v : v === undefined ? [] : [v]).map((s) => s.trim()).filter(Boolean);

/**
 * The query we send to the API, built from the page's own URL. Only the filters we know are kept, in a stable
 * order, so a crafted URL cannot add parameters (limit, storeId, ...). The cursor is only ever passed in by the
 * caller, never read from the URL here. The API validates everything again; this is tidiness, not security.
 */
export function ordersQuery(searchParams: SearchParams, cursor?: string): URLSearchParams {
  const out = new URLSearchParams();
  const q = first(searchParams["q"]);
  if (q) out.append("q", q);
  for (const status of many(searchParams["status"])) out.append("status", status);
  const from = first(searchParams["from"]);
  if (from) out.append("from", from);
  const to = first(searchParams["to"]);
  if (to) out.append("to", to);
  if (cursor) out.append("cursor", cursor);
  return out;
}

/**
 * The link from a list row to its detail pane. The filters (and the current page's cursor) are kept, so opening a
 * row never changes which orders the list shows. The id is encoded: a crafted id cannot add parameters.
 */
export function orderHref(base: string, filters: URLSearchParams, orderId: string, cursor?: string): string {
  const out = new URLSearchParams(filters);
  out.delete("cursor");
  out.delete("order");
  if (cursor) out.append("cursor", cursor);
  out.append("order", orderId);
  return `${base}?${out.toString()}`;
}
