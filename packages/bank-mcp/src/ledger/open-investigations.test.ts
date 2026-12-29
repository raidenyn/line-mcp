import { describe, expect, it } from 'vitest';
import { amountChanged, type Money } from './open-investigations';

const thb = (amount: number): Money => ({ amount, currency: 'THB' });

describe('amountChanged', () => {
  const entry = thb(12500);

  it.each<[string, Money, Money | null]>([
    ['there is no evidence', thb(13000), null],
    ['the evidence has another currency', thb(13000), { amount: 12500, currency: 'USD' }],
    ['the message says the amount at the link', thb(12000), thb(12000)],
    ['the message says the amount of the entry', thb(12500), thb(12000)],
    ['the message says another currency', { amount: 13000, currency: 'USD' }, thb(12500)],
  ])('is false when %s', (_case, own, decided) => {
    expect(amountChanged(entry, own, decided)).toBe(false);
  });

  it('is true for another amount', () => {
    expect(amountChanged(entry, thb(13000), thb(12500))).toBe(true);
  });
});
