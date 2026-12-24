import { describe, expect, it } from 'vitest';
import { NO_CORRECTIONS, correctionStep, readFactsOf, storedFacts, type StatedFacts } from './corrections';
import type { TransactionFacts } from './facts';

const STORED: StatedFacts = {
  amount: 1000, currency: 'USD', direction: 'out', date: '2026-06-01', occurred_at: 5, account_identifier: 'x1', merchant_code: 'cafe',
  stated_base_amount: 35_200,
};
const other = (amount: number): StatedFacts => ({ ...STORED, amount });
const pending = (facts: StatedFacts): StatedFacts & { id: string } => ({ ...facts, id: 'k1' });

describe('correctionStep', () => {
  it('proposes a read that differs in any fact, the stated base amount included', () => {
    const changes: Array<Partial<StatedFacts>> = [
      { amount: 1001 }, { currency: 'EUR' }, { direction: 'in' }, { date: '2026-06-02' }, { occurred_at: null }, { account_identifier: null },
      { merchant_code: 'bar' }, { stated_base_amount: 35_300 }, { stated_base_amount: null },
    ];
    for (const change of changes) {
      const read = { ...STORED, ...change };
      expect(correctionStep(STORED, read, NO_CORRECTIONS), JSON.stringify(change)).toEqual({ ended: null, proposed: read });
    }
    expect(correctionStep(STORED, { ...STORED }, NO_CORRECTIONS)).toEqual({ ended: null, proposed: null });
  });

  it.each<[string, StatedFacts | null, StatedFacts[], ReturnType<typeof correctionStep>]>([
    ['keeps it for the same facts', other(2), [], { ended: null, proposed: null }],
    ['replaces it for other facts', other(3), [], { ended: 'replaced', proposed: other(3) }],
    ['withdraws it for the stored facts', STORED, [], { ended: 'withdrawn', proposed: null }],
    ['withdraws it for rejected facts', other(3), [other(4), other(3)], { ended: 'withdrawn', proposed: null }],
    ['withdraws it when no template reads the message', null, [], { ended: 'withdrawn', proposed: null }],
  ])('with a pending proposal: %s', (_name, read, rejected, step) => {
    expect(correctionStep(STORED, read, { pending: pending(other(2)), rejected })).toEqual(step);
  });

  it('proposes nothing without a reading and nothing that was rejected', () => {
    expect(correctionStep(STORED, null, NO_CORRECTIONS)).toEqual({ ended: null, proposed: null });
    expect(correctionStep(STORED, other(2), { pending: null, rejected: [other(2)] })).toEqual({ ended: null, proposed: null });
  });
});

describe('the compared facts', () => {
  const facts: TransactionFacts = {
    amount: 1000, currency: 'USD', direction: 'out', date: '2026-06-01', occurred_at: 5, account_identifier: 'x1', merchant_code: 'cafe',
  };
  const account = { amount: 35_200, currency: 'THB', balance: '1' };

  it('takes a stated base amount from a stored value without a rate only', () => {
    const stated = (base_amount: number | null, fx_rate: number | null): number | null =>
      storedFacts({ ...facts, base_amount, fx_rate }, 'THB').stated_base_amount;
    expect([stated(35_200, null), stated(35_200, 35.2), stated(null, null)]).toEqual([35_200, null, null]);
    expect(storedFacts({ ...facts, base_amount: 1000, fx_rate: null }, 'USD').stated_base_amount).toBeNull();
  });

  it('takes it from a read in the base currency only, and never for a transaction in it', () => {
    const read = (change: object, base = 'THB'): number | null =>
      readFactsOf({ facts, account: { ...account, ...change }, reversal: false }, base).stated_base_amount;
    expect([read({}), read({ currency: 'EUR' }), read({ currency: null }), read({ amount: null })]).toEqual([35_200, null, null, null]);
    expect(read({ currency: 'USD' }, 'USD')).toBeNull();
  });
});
