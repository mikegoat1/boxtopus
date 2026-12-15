import { fractionDigits } from "../../money.js";

/**
 * Woo sends money as decimal strings ("103.25"). Convert to integer minor units by string arithmetic, never
 * through floats: 1.15 * 100 is 114.99999999999999 in JavaScript. Extra precision rounds half up (away from zero).
 * An empty string means "unset" and is 0.
 */
export function decimalToMinor(value: string, currency: string): number {
  if (value === "") return 0;
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) throw new Error(`invalid money amount: ${JSON.stringify(value)}`);
  const [, sign, whole, fraction = ""] = match;
  const digits = fractionDigits(currency);
  let minor = BigInt(whole! + fraction.slice(0, digits).padEnd(digits, "0"));
  if (fraction.length > digits && fraction.charCodeAt(digits) >= 53) minor += 1n; // next digit is 5 or more
  const result = Number(sign === "-" ? -minor : minor);
  if (!Number.isSafeInteger(result)) throw new Error(`invalid money amount: ${JSON.stringify(value)} is too large`);
  return result;
}
