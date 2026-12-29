import { describe, expect, it } from 'vitest';
import { fingerprint } from './acknowledge';
import type { LedgerTransaction } from './ledger-store';

const row = {
  id: 't1', state: 'auto', amount: 100, currency: 'THB', direction: 'out', date: '2026-06-05', occurred_at: null, account_identifier: 'x1',
  merchant_code: 'cafe', base_amount: null, fx_rate: null, merchant: 'Cafe', category: 'Food', reversal: false, refunded: false, duplicate_of: null,
  tags: [], text: null, needs_review: true, settlement: null,
} as unknown as LedgerTransaction;

describe('fingerprint', () => {
  it('changes with everything that an acknowledgement freezes', () => {
    const changes: Array<Partial<LedgerTransaction>> = [
      { id: 't2' }, { state: 'suggested' }, { amount: 101 }, { currency: 'USD' }, { direction: 'in' }, { date: '2026-06-04' }, { occurred_at: 0 },
      { account_identifier: null }, { merchant_code: 'cafe 2' }, { base_amount: 100 }, { fx_rate: 1 }, { merchant: 'Bistro' },
      { category: 'Travel' }, { reversal: true }, { refunded: true }, { duplicate_of: 't2' },
    ];
    const all = [row, ...changes.map((change) => ({ ...row, ...change }))].map((changed) => fingerprint([changed]));
    expect(new Set(all).size).toBe(changes.length + 1);
  });

  it('does not change with what is not frozen, or with rows that are not auto', () => {
    const other = { ...row, id: 't2', state: 'suggested' } as LedgerTransaction;
    expect(fingerprint([{ ...row, tags: ['Trip'], text: 'PAY', needs_review: false }, other])).toBe(fingerprint([row]));
    expect(fingerprint([other])).toBe(fingerprint([]));
  });
});

const under = (base_amount: number | null): LedgerTransaction =>
  ({ ...row, base_amount: 101, settlement: { billed_amount: 101, valuation: { base_amount, fx_rate: null } } });

describe('fingerprint of a settled row', () => {
  it('leaves the token of a page without a settlement as it was before settlements', () => {
    expect(fingerprint([row])).toBe('b30056ea45dcd6ec');
  });

  it('gives a hidden row another token', () => {
    expect(fingerprint([{ ...row, hidden: true }])).not.toBe(fingerprint([row]));
    expect(fingerprint([{ ...row, hidden: false }])).toBe('b30056ea45dcd6ec');
  });

  it('changes with a settlement, its undoing and a new value under it', () => {
    const plain = { ...row, base_amount: 101 };
    const all = [plain, under(null), under(100), under(102)].map((one) => fingerprint([one]));
    expect(new Set(all).size).toBe(4);
    expect(fingerprint([{ ...under(100), base_amount: 101, settlement: null }])).toBe(all[0]);
  });

  it('changes with an adoption, its undoing and a new own amount under it', () => {
    const adopted = (amount: number): LedgerTransaction => ({
      ...under(100), amount: 10000, currency: 'USD',
      settlement: { billed_amount: 101, valuation: { base_amount: 100, fx_rate: null }, original: { amount, currency: 'THB' } },
    });
    const all = [under(100), adopted(348500), adopted(348000)].map((one) => fingerprint([one]));
    expect(new Set(all).size).toBe(3);
    expect(fingerprint([under(100)])).toBe(all[0]);
  });
});

const original = {
  amount: 100, currency: 'THB', date: '2026-06-05', occurred_at: null, base_amount: null, fx_rate: null,
};

describe('fingerprint of a corrected row', () => {
  it('keeps the token of a row without a correction and gives a corrected one another', () => {
    expect(fingerprint([{ ...row, corrected: null }])).toBe('b30056ea45dcd6ec');
    const changes = [{}, { amount: 1 }, { currency: 'USD' }, { date: '2026-06-04' }, { occurred_at: 0 }, { base_amount: 1 }, { fx_rate: 2 }];
    const all = changes.map((change) => fingerprint([{ ...row, corrected: { original: { ...original, ...change } } }]));
    expect(new Set([...all, 'b30056ea45dcd6ec']).size).toBe(changes.length + 1);
  });
});

describe('fingerprint of a row under investigation', () => {
  const investigation = (revision: number, id = 'i1') => ({ investigation_id: id, revision }) as LedgerTransaction['investigation'];

  it('keeps the token of a row without one and changes with it and its revision', () => {
    expect(fingerprint([{ ...row, investigation: null }])).toBe('b30056ea45dcd6ec');
    const all = [null, investigation(1), investigation(2), investigation(1, 'i2')]
      .map((value) => fingerprint([{ ...row, investigation: value }]));
    expect(new Set(all).size).toBe(4);
  });
});
