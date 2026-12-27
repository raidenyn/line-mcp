import { invalidArgument } from './errors';

/** What may stand between the groups of a card number: spaces, any hyphen or dash, the minus sign, invisible characters. */
const SEPARATORS = /[\s\p{Pd}\p{Cf}\u2212]+/gu;
/** Digits with separators between them, such as a card number is written. */
const DIGIT_RUN = /\d+(?: \d+)*/g;
const DIGIT = /\p{Nd}/u;

const CARD_MIN = 13;
const CARD_MAX = 19;

function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    const digit = Number(digits[digits.length - 1 - index]) * (index % 2 === 0 ? 1 : 2);
    sum += digit > 9 ? digit - 9 : digit;
  }
  return sum % 10 === 0;
}

/** Whether a series of whole neighbouring groups starting at `start` is a card number. */
function cardStartingAt(groups: readonly string[], start: number): boolean {
  let digits = '';
  for (let end = start; end < groups.length && digits.length < CARD_MAX; end += 1) {
    digits += groups[end];
    if (digits.length >= CARD_MIN && digits.length <= CARD_MAX && passesLuhn(digits)) return true;
  }
  return false;
}

/** The value of a decimal digit of any script: the digits of each script are ten neighbouring code points from zero. */
function digitValue(digit: string): string {
  const code = digit.codePointAt(0)!;
  let zero = code;
  while (DIGIT.test(String.fromCodePoint(zero - 1))) zero -= 1;
  return String((code - zero) % 10);
}

/** The text with plain digits and one space for each run of separators. */
function plain(text: string): string {
  return text.normalize('NFKC').replace(/\p{Nd}/gu, digitValue).replace(SEPARATORS, ' ');
}

/** Whether a text holds a full card number: 13 to 19 digits in whole neighbouring groups that pass the Luhn check. */
export function holdsCardNumber(text: string): boolean {
  return (plain(text).match(DIGIT_RUN) ?? []).some((run) => {
    const groups = run.split(' ');
    return groups.some((_group, start) => cardStartingAt(groups, start));
  });
}

/** Signs of a file or a credential. A credential without such a sign cannot be recognised. */
const PRIVATE_SIGNS = [
  /%PDF-/,
  /JVBERi0/,
  /-----BEGIN /,
  /\bBearer\s+\S{16,}/i,
  /(?<![A-Za-z0-9])(?:password|passcode|PIN|CVV|CVC|OTP|secret|token|api[\s_-]?key)\s*[:=]\s*\S/i,
];

/** Refuses a free text that holds a card number, a file or a credential, without repeating it. */
export function requirePrivateText(text: string, field: string): void {
  if (holdsCardNumber(text)) {
    throw invalidArgument(field, `${field} must not hold a full card number; its last digits are enough`);
  }
  if (PRIVATE_SIGNS.some((sign) => sign.test(text))) {
    throw invalidArgument(field, `${field} must not hold a file or a credential`);
  }
}
