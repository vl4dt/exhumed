/**
 * Formats a signed integer `scaled` as a decimal string with exactly `fractionDigits`
 * digits after the point. The value is the integer divided by 10^fractionDigits, so
 * `formatScaledDecimal(12345n, 4)` is `"1.2345"` and `formatScaledDecimal(-5n, 4)` is
 * `"-0.0005"`. The arithmetic stays in `bigint`, so no precision is lost. With
 * `fractionDigits` of 0 the result is the integer with no decimal point.
 *
 * `fractionDigits` must be a non-negative integer; callers validate it before the call.
 */
export function formatScaledDecimal(scaled: bigint, fractionDigits: number): string {
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const sign = negative ? '-' : '';
  if (fractionDigits <= 0) return `${sign}${abs.toString()}`;
  const divisor = 10n ** BigInt(fractionDigits);
  const whole = abs / divisor;
  const frac = (abs % divisor).toString().padStart(fractionDigits, '0');
  return `${sign}${whole.toString()}.${frac}`;
}
