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

/** A text as it is compared: without blanks, and its significant words. */
interface Read { whole: string; words: string[] }

const readText = (text: string): Read => ({ whole: parts(text).join(''), words: significantWords(text) });

/** One word equals the other, or one of at least 4 characters starts it. */
const wordsAgree = (a: string, b: string): boolean => {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short === long || ([...short].length >= 4 && long.startsWith(short));
};

/** A text without a significant word can only agree whole. */
const textsAgree = (a: Read, b: Read): boolean => a.whole === b.whole
  || a.words.some((word) => b.words.some((other) => wordsAgree(word, other)));

/** `merchantFit` that reads each text once, for comparing many pairs of few texts. */
export function merchantComparer(): (a: MerchantText, b: MerchantText) => Fit {
  const known = new Map<string, Read>();
  const read = (text: string | null): Read => {
    let found = known.get(text ?? '');
    if (!found) known.set(text ?? '', found = readText(text ?? ''));
    return found;
  };
  return (a, b) => {
    const [mine, theirs] = [read(a.text), read(b.text)];
    if (mine.whole === '' || theirs.whole === '') return 'unknown';
    if (a.merchant !== null && a.merchant === b.merchant) return 'same';
    return textsAgree(mine, theirs) ? 'same' : 'other';
  };
}

export const merchantFit = (a: MerchantText, b: MerchantText): Fit => merchantComparer()(a, b);
