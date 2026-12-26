/** Digits with spaces or hyphens between them, such as a card number is written. */
const DIGIT_RUN = /\d+(?:[\s-]+\d+)*/g;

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

/** Whether a text holds a full card number: 13 to 19 digits in whole neighbouring groups that pass the Luhn check. */
export function holdsCardNumber(text: string): boolean {
  return (text.match(DIGIT_RUN) ?? []).some((run) => {
    const groups = run.split(/[\s-]+/);
    return groups.some((_group, start) => cardStartingAt(groups, start));
  });
}
