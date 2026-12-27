/** Whether two texts of a statement and an alert can name one merchant. */

export interface MerchantText { text: string | null; merchant: number | null } // the owner's merchant for the text, if any
export type Fit = 'same' | 'other' | 'unknown';

const FILLERS = new Set([
  'the', 'and', 'www', 'com', 'net', 'ltd', 'inc', 'tha', 'thailand', 'bangkok', 'bkk', 'payment', 'purchase', 'card',
]);

/** The runs of letters, marks and digits of a text, compared without case and width. */
const parts = (text: string): string[] => text.normalize('NFKC').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

const significant = (part: string): boolean => [...part].length >= 3 && !/^\p{N}+$/u.test(part) && !FILLERS.has(part);

export function significantWords(text: string): string[] {
  return [...new Set(parts(text).filter(significant))];
}

/** One word equals the other, or one of at least 4 characters starts it. */
const wordsAgree = (a: string, b: string): boolean => {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short === long || ([...short].length >= 4 && long.startsWith(short));
};

/** A text without a significant word can only agree whole. */
const textsAgree = (a: string, b: string): boolean => parts(a).join('') === parts(b).join('')
  || significantWords(a).some((word) => significantWords(b).some((other) => wordsAgree(word, other)));

const missing = (text: string | null): boolean => text === null || parts(text).length === 0;

export function merchantFit(a: MerchantText, b: MerchantText): Fit {
  if (missing(a.text) || missing(b.text)) return 'unknown';
  if (a.merchant !== null && a.merchant === b.merchant) return 'same';
  return textsAgree(a.text!, b.text!) ? 'same' : 'other';
}
