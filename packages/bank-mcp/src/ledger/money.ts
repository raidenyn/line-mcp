/** ISO 4217 currencies whose minor unit is not two digits. */
const MINOR_DIGITS: Readonly<Record<string, number>> = {
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0, RWF: 0, UGX: 0, UYI: 0,
  VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
  CLF: 4, UYW: 4,
};

/**
 * Digits of a currency's minor unit. The runtime's `Intl` data is no source:
 * it reports 0 for HUF and IDR, where ISO 4217 has 2.
 */
export function minorDigits(currency: string): number {
  return Object.hasOwn(MINOR_DIGITS, currency) ? MINOR_DIGITS[currency] : 2;
}

export interface ParsedAmount {
  /** Non-negative integer in the currency's minor unit. */
  amount: number;
  /** The sign written in the text, if any. */
  sign: '+' | '-' | null;
}

/**
 * Reads a captured amount exactly, without floating-point arithmetic. Digits
 * beyond the minor unit round half up. `null` when the text does not start
 * with a number or the result is not a safe integer.
 */
export function parseAmount(captured: string, digits: number): ParsedAmount | null {
  const match = /^([+\-−])?(?:(\d+)(?:\.(\d*))?|\.(\d+))/.exec(captured.replace(/[\s,]/g, ''));
  if (!match) return null;
  const whole = match[2] ?? '0';
  const fraction = match[3] ?? match[4] ?? '';
  const kept = fraction.slice(0, digits).padEnd(digits, '0');
  const roundUp = fraction.charAt(digits) >= '5';
  const minor = BigInt(whole + kept) + (roundUp ? 1n : 0n);
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const sign = match[1] === undefined ? null : match[1] === '+' ? '+' : '-';
  return { amount: Number(minor), sign };
}

/** Minor units of an unsigned decimal with at most `digits` digits after the point; it never rounds. */
export function exactMinor(text: string, digits: number): bigint | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return null;
  const fraction = match[2] ?? '';
  return fraction.length > digits ? null : BigInt(match[1] + fraction.padEnd(digits, '0'));
}

/** The exact decimal text of a stored amount or a sum: 123450 THB is `1234.50`, and -5 is `-0.05`. */
export function formatAmount(amount: number | bigint, digits: number): string {
  if (amount < 0) return `-${formatAmount(-amount, digits)}`;
  if (digits === 0) return String(amount);
  const text = String(amount).padStart(digits + 1, '0');
  return `${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

/** `amount` divided by a positive number of days, exact and rounded half away from zero. */
export function perDay(amount: bigint, days: number): bigint {
  if (amount < 0n) return -perDay(-amount, days);
  const divisor = BigInt(days);
  return (2n * amount + divisor) / (2n * divisor);
}

/** A captured number as plain decimal text (`-1234.50`), `null` when the text does not start with a number. */
export function readDecimal(captured: string): string | null {
  const match = /^([+\-−])?(?:(\d+)(?:\.(\d*))?|\.(\d+))/.exec(captured.replace(/[\s,]/g, ''));
  if (!match) return null;
  const fraction = match[3] ?? match[4] ?? '';
  const sign = match[1] === undefined || match[1] === '+' ? '' : '-';
  return `${sign}${match[2] ?? '0'}${fraction ? `.${fraction}` : ''}`;
}

/** The shortest decimal text of a positive finite number as an integer and its count of fraction digits. */
function decimalOf(value: number): { units: bigint; scale: number } {
  const [mantissa, exponent = '0'] = String(value).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const scale = fraction.length - Number(exponent);
  const units = BigInt(whole + fraction);
  return scale < 0 ? { units: units * 10n ** BigInt(-scale), scale: 0 } : { units, scale };
}

/** A rate as decimal text without an exponent. */
export function rateText(rate: number): string {
  const { units, scale } = decimalOf(rate);
  return formatAmount(units, scale);
}

/**
 * `amount` minor units times `rate`, in the minor unit of the target currency,
 * exact and rounded half up. `null` when the result is not a safe integer.
 */
export function convertAmount(amount: number, fromDigits: number, rate: number, toDigits: number): number | null {
  const { units, scale } = decimalOf(rate);
  const numerator = BigInt(amount) * units * 10n ** BigInt(toDigits);
  const denominator = 10n ** BigInt(scale + fromDigits);
  const result = (2n * numerator + denominator) / (2n * denominator);
  return result > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(result);
}

/** A plain decimal as minor units; digits beyond them round towards the inside of the range it bounds. */
export function amountBound(decimal: string, digits: number, bound: 'min' | 'max'): bigint {
  const [whole, fraction = ''] = decimal.split('.');
  const minor = BigInt(whole + fraction.slice(0, digits).padEnd(digits, '0'));
  return bound === 'min' && /[1-9]/.test(fraction.slice(digits)) ? minor + 1n : minor;
}
