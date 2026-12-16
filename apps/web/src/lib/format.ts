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

/** The time of day in the store's timezone ("6:11 PM"). The day is shown by the group heading above the row. */
export function formatTime(iso: string, timeZone: string, locale = "en-US"): string {
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat(locale, { timeZone, timeStyle: "short" }).format(date);
  } catch {
    return new Intl.DateTimeFormat(locale, { timeZone: "UTC", timeStyle: "short" }).format(date);
  }
}

/** The store's calendar day for an instant, as "YYYY-MM-DD" (en-CA prints dates in that order). */
function dayKey(iso: string, timeZone: string): string {
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function dayLabel(key: string, todayKey: string, yesterdayKey: string): string {
  if (key === todayKey) return "Today";
  if (key === yesterdayKey) return "Yesterday";
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  // Noon UTC, formatted in UTC, so the calendar day cannot slip across a timezone edge.
  const noon = new Date(Date.UTC(y, m - 1, d, 12));
  const sameYear = y === Number(todayKey.slice(0, 4));
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) }).format(noon);
}

/**
 * Splits a newest-first list into runs that share a calendar day IN THE STORE'S TIMEZONE, so a long list reads as
 * "Today", "Yesterday", "Sun, Nov 29" and each row only needs its time. The order is kept; a run ends when the
 * store's day changes. `now` is a parameter so the labels are testable.
 */
export function groupByDay<T extends { placedAt: string }>(
  items: readonly T[],
  timeZone: string,
  now: string | Date = new Date(),
): { key: string; label: string; orders: T[] }[] {
  const nowIso = typeof now === "string" ? now : now.toISOString();
  const todayKey = dayKey(nowIso, timeZone);
  const yesterday = new Date(`${todayKey}T00:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const yesterdayKey = yesterday.toISOString().slice(0, 10);

  const groups: { key: string; label: string; orders: T[] }[] = [];
  for (const item of items) {
    const key = dayKey(item.placedAt, timeZone);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.orders.push(item);
    else groups.push({ key, label: dayLabel(key, todayKey, yesterdayKey), orders: [item] });
  }
  return groups;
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
