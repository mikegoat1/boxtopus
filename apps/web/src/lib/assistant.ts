/** Pure helpers for the assistant page, kept apart from React so they are easy to test. */

/** What a person types for an order: "#1001", " 1001 ". */
export function cleanOrderNumber(input: string): string {
  return input.trim().replace(/^#/, "").trim();
}

/** The orders search matches prefixes ("100" finds 1001), so pick only the order whose number is EXACTLY what was typed. */
export function pickOrder<T extends { number: string }>(orders: readonly T[], typed: string): T | null {
  const wanted = cleanOrderNumber(typed).toLowerCase();
  if (!wanted) return null;
  return orders.find((o) => o.number.toLowerCase() === wanted) ?? null;
}

export type AiFailure = { kind: "subscription" | "other"; message: string };

export function describeAiFailure(status: number): AiFailure {
  if (status === 402) return { kind: "subscription", message: "The assistant is a paid feature and the store owner has no active subscription." };
  if (status === 404) return { kind: "other", message: "The assistant is not set up on this server, or the order was not found." };
  if (status === 429) return { kind: "other", message: "Too many assistant requests for this store. Wait a minute and try again." };
  if (status === 502) return { kind: "other", message: "The assistant is unavailable right now. Try again in a moment." };
  return { kind: "other", message: "Something went wrong. Try again." };
}
