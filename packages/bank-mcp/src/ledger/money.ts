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
