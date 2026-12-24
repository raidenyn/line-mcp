import { describe, expect, it } from 'vitest';
import { fingerprint } from './acknowledge';
import type { LedgerTransaction } from './ledger-store';

const row = {
  id: 't1', state: 'auto', amount: 100, currency: 'THB', direction: 'out', date: '2026-06-05', occurred_at: null, account_identifier: 'x1',
  merchant_code: 'cafe', base_amount: null, fx_rate: null, merchant: 'Cafe', category: 'Food', reversal: false, refunded: false, duplicate_of: null,
  tags: [], text: null, needs_review: true,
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
