/**
 * Turn a stored shipping address into display lines.
 *
 * The address is JSON copied from the shop, so it is untrusted and can be missing, partial or the wrong shape.
 * It accepts the WooCommerce field names and the shorter ones the demo data uses. Anything else is ignored.
 * It returns plain strings only: React escapes them, and nothing here builds HTML.
 */

const MAX_LINE = 200;

function field(source: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim() !== "") return value.trim().slice(0, MAX_LINE);
  }
  return "";
}

export function formatAddress(raw: unknown): string[] | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const a = raw as Record<string, unknown>;

  const name = field(a, "name") || [field(a, "first_name"), field(a, "last_name")].filter(Boolean).join(" ");
  const city = field(a, "city");
  const state = field(a, "state");
  // The comma goes between city and state only: "San Francisco, CA 94105", but "London N1" when there is no state.
  const place = city && state ? `${city}, ${state}` : city || state;
  const cityLine = [place, field(a, "postcode")].filter(Boolean).join(" ");

  const lines = [name, field(a, "company"), field(a, "address_1", "line1"), field(a, "address_2", "line2"), cityLine, field(a, "country")]
    .map((line) => line.slice(0, MAX_LINE))
    .filter(Boolean);
  return lines.length > 0 ? lines : null;
}
