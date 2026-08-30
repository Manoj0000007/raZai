/**
 * Money formatting.
 *
 * One function, used everywhere, so a price can never be formatted two
 * different ways on two different screens. Input is always integer paise —
 * see decisions.md 001 for why nothing here takes a float.
 */

export function rupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** Compact form for headers and badges: ₹749 rather than ₹749.00. */
export function rupeesShort(paise: number): string {
  const whole = paise / 100;
  return `₹${whole.toLocaleString("en-IN", {
    minimumFractionDigits: whole % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}
