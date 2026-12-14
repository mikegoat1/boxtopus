/**
 * Order date filters.
 *
 * A DATE-ONLY value ("2026-11-01") means a whole calendar day IN THE STORE'S TIMEZONE, because that is what a
 * shop owner means by "orders on Nov 1": an order at 11:30 PM Los Angeles time is already Nov 2 in UTC.
 * Days are not always 24 hours (25 when daylight saving ends, 23 when it starts), so the end of a day is
 * "midnight of the NEXT local day", never "start + 24h". Node 26 ships `Temporal`, which does this correctly.
 *
 * A full INSTANT ("2026-11-01T12:00:00Z", offset required) is used exactly as given.
 */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export type Boundary =
  | { kind: "day"; date: Temporal.PlainDate }
  | { kind: "instant"; instant: Temporal.Instant };

/** null when the value is not a real date or an instant carrying an offset. Impossible dates are rejected, not clamped. */
export function parseBoundary(value: string): Boundary | null {
  try {
    if (DATE_ONLY.test(value)) {
      // overflow "reject": Feb 30 is an error, not "Feb 28".
      return { kind: "day", date: Temporal.PlainDate.from(value, { overflow: "reject" }) };
    }
    // Instant.from requires an offset (Z or +hh:mm): a time without one would be a timezone guess.
    return { kind: "instant", instant: Temporal.Instant.from(value) };
  } catch {
    return null;
  }
}

export interface DateRange {
  /** Inclusive lower bound on placed_at. */
  gte?: Date;
  /** EXCLUSIVE upper bound on placed_at. */
  lt?: Date;
}

const toDate = (instant: Temporal.Instant) => new Date(instant.epochMilliseconds);

/** Inputs must already have passed parseBoundary (the query schema checks that). */
export function resolveRange(input: { from?: string; to?: string }, timeZone: string): DateRange {
  const range: DateRange = {};

  if (input.from !== undefined) {
    const b = parseBoundary(input.from);
    if (!b) throw new RangeError(`invalid from: ${input.from}`);
    range.gte = toDate(b.kind === "day" ? b.date.toZonedDateTime(timeZone).toInstant() : b.instant);
  }

  if (input.to !== undefined) {
    const b = parseBoundary(input.to);
    if (!b) throw new RangeError(`invalid to: ${input.to}`);
    // A date-only `to` INCLUDES that day, so the exclusive bound is the start of the next local day.
    range.lt = toDate(b.kind === "day" ? b.date.add({ days: 1 }).toZonedDateTime(timeZone).toInstant() : b.instant);
  }

  return range;
}
