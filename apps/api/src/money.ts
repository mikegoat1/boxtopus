/** Shared money helpers: integer minor units (cents) are the only money representation in the app. */

const digitsCache = new Map<string, number>();

/** How many decimal places this currency has (USD 2, JPY 0, KWD 3). Unknown codes fall back to 2. */
export function fractionDigits(currency: string): number {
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
