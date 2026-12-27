/** What the text of a bank message says beside the facts a template reads out of it. */

const HOLD = /\bhold\b|authori[sz]ation\s+hold|pre-?authori[sz]|กันวงเงิน/i;

export const isHold = (text: string): boolean => HOLD.test(text);

/** The value of a decimal digit of any script: the digits of one script are ten characters in a row from its zero. */
function digitValue(digit: string): string {
  const code = digit.codePointAt(0)!;
  let zero = code;
  while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero -= 1;
  return String((code - zero) % 10);
}

/** Thousands groups of three with one kind of separator between them, or plain digits. */
const WHOLE = /^(?:\d+|\d{1,3}([.,\p{Zs}])\d{3}(?:\1\d{3})*)$/u;

/** The minor units of a whole number, or `null` when the text is none. */
function wholeUnits(text: string, digits: number): number | null {
  return WHOLE.test(text) ? Number(text.replace(/\D/g, '')) * 10 ** digits : null;
}

/** Zeros beyond the currency's decimals say nothing, but three of them are a group of thousands. */
function fits(fraction: string, digits: number): boolean {
  if (fraction.length <= digits) return true;
  return fraction.length !== 3 && /^0*$/.test(fraction.slice(digits));
}

/** The minor units with a last `.` or `,` as the decimal point, or `null` when the text cannot be read so. */
function decimalUnits(text: string, digits: number): number | null {
  const match = /^(.*)([.,])(\d+)$/u.exec(text);
  if (!match) return null;
  const [, whole, point, fraction] = match;
  if (!fits(fraction, digits) || whole.includes(point)) return null;
  const units = wholeUnits(whole, digits);
  return units === null ? null : units + Number(fraction.slice(0, digits).padEnd(digits, '0'));
}

const readsAs = (text: string, minor: number, digits: number): boolean =>
  wholeUnits(text, digits) === minor || decimalUnits(text, digits) === minor;

/** Longer than any amount that can be stored, separators included. */
const LONGEST = 30;

/** A blank can end a number, so every stretch between blanks is a reading of its own. */
function stretches(run: string): string[] {
  const pieces = run.split(/(\p{Zs})/u);
  const found: string[] = [];
  for (let from = 0; from < pieces.length; from += 2) {
    let text = '';
    for (let to = from; to < pieces.length && text.length <= LONGEST; to += 2) {
      text += (to === from ? '' : pieces[to - 1]) + pieces[to];
      found.push(text);
    }
  }
  return found;
}

export function statesAmount(text: string, minor: number, digits: number): boolean {
  const plain = text.replace(/\p{Nd}/gu, digitValue);
  const runs = plain.match(/\d+(?:[.,\p{Zs}]\d+)*/gu) ?? [];
  return runs.some((run) => stretches(run).some((stretch) => readsAs(stretch, minor, digits)));
}
