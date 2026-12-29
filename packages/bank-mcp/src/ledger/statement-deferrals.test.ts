import { describe, expect, it } from 'vitest';
import { type CoveredBill, nextCovered } from './statement-deferrals';

const bill = (statement_id: string, from: string, to: string, ...cards: Array<string | null>): CoveredBill =>
  ({ statement_id, from, to, cards: cards.length > 0 ? cards : ['card-a'] });
const BILLS = {
  deferring: bill('deferring', '2026-12-06', '2027-01-05'),
  february: bill('february', '2027-02-06', '2027-03-05'),
  january: bill('january', '2027-01-06', '2027-02-05'),
  long: bill('long', '2027-01-01', '2027-02-05'),
  twin: bill('twin', '2027-01-06', '2027-02-05'),
  sameEnd: bill('same-end', '2026-12-20', '2027-01-05'),
  wholeAccount: bill('whole', '2027-01-06', '2027-02-05', null),
  otherCard: bill('other', '2027-01-06', '2027-02-05', 'card-b'),
};
const onCard = { account: 'bank', card: 'card-a' };
const next = (...bills: CoveredBill[]): string | null => nextCovered('bank', bills, 'deferring', onCard);

describe('the next covered bill', () => {
  const { deferring, february, january, long, twin, sameEnd, wholeAccount, otherCard } = BILLS;

  it.each<[string, CoveredBill[], string | null]>([
    ['the earliest last day', [deferring, february, january], 'january'],
    ['then the earliest first day', [deferring, january, long], 'long'],
    ['then the first saved', [deferring, january, twin], 'january'],
    ['not a bill with the same last day', [deferring, sameEnd, february], 'february'],
    ['a section of the account for a card', [deferring, wholeAccount], 'whole'],
    ['not a bill of another card', [deferring, otherCard, february], 'february'],
    ['none', [deferring, otherCard], null],
    ['none when the deferring bill has no period', [january], null],
  ])('takes %s', (_, bills, expected) => {
    expect(next(...bills)).toBe(expected);
  });
});
