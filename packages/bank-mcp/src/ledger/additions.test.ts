import { describe, expect, it } from 'vitest';
import { LedgerError } from './errors';
import { exactAmount, parseAdditions } from './additions';

it.each([
  ['350', 2, 35_000], ['350.0', 2, 35_000], ['350.00', 2, 35_000], ['0.01', 2, 1], ['007.5', 2, 750], ['7', 0, 7], ['1.250', 3, 1250],
  ['90071992547409.91', 2, Number.MAX_SAFE_INTEGER],
])('reads %j with %i digits', (text, digits, amount) => expect(exactAmount(text, digits)).toBe(amount));

it.each([
  ['0', 2], ['0.00', 2], ['-5', 2], ['+5', 2], ['5 THB', 2], ['1,000.00', 2], ['10.005', 2], ['10.000', 2], ['7.0', 0], ['.5', 2], ['5.', 2],
  ['1e3', 2], ['', 2], [' 5', 2], ['90071992547409.92', 2],
])('refuses %j with %i digits', (text, digits) => expect(exactAmount(text, digits)).toBeNull());

const ENTRY = { account_id: 'a-1', date: '2026-05-30', description: 'Lunch', direction: 'out', amount: '350.00', currency: 'THB' };

function refusedField(value: unknown): string {
  try {
    parseAdditions(value);
  } catch (error) {
    expect(error).toBeInstanceOf(LedgerError);
    const { code, details } = error as LedgerError;
    expect(code).toBe('invalid_argument');
    return details!.field as string;
  }
  throw new Error('Expected a refusal');
}

const second = (change: object): unknown => [ENTRY, { ...ENTRY, ...change }];

describe('parseAdditions', () => {
  it.each([
    ['amount', '0'], ['amount', '-5'], ['amount', '+5'], ['amount', '5 THB'], ['amount', '1,000.00'], ['amount', '10.005'],
    ['amount', '90071992547409.92'], ['currency', 'ABC'], ['date', '2026-02-30'], ['time', '24:00'], ['time', '9:5'],
    ['direction', 'both'], ['description', '   '], ['description', 'x'.repeat(201)], ['account_id', 5], ['card_id', null],
  ])('refuses the %s %j and names the field', (name, value) => {
    expect(refusedField(second({ [name]: value }))).toBe(`transactions[1].${name}`);
  });

  it('says to send an amount as a text', () => {
    expect(() => parseAdditions([{ ...ENTRY, amount: 350 }])).toThrow(/text/);
  });

  it.each(['account_id', 'date', 'description', 'direction', 'amount', 'currency'])('refuses a missing %s', (name) => {
    const rest = Object.fromEntries(Object.entries(ENTRY).filter(([key]) => key !== name));
    expect(refusedField([rest])).toBe(`transactions[0].${name}`);
  });

  it('refuses an unknown field, such as a saved statement entry', () => {
    expect(refusedField(second({ entry_id: 'e-1' }))).toBe('transactions[1].entry_id');
  });

  it('takes 1 to 100 entries', () => {
    expect(refusedField([])).toBe('transactions');
    expect(refusedField(Array(101).fill(ENTRY))).toBe('transactions');
    expect(refusedField('x')).toBe('transactions');
    expect(refusedField([null])).toBe('transactions[0]');
    expect(parseAdditions(Array(100).fill(ENTRY))).toHaveLength(100);
  });

  it('brings the values into the stored form', () => {
    expect(parseAdditions([{ ...ENTRY, currency: 'thb', description: '  Lunch   at  Som Tam ' }])).toEqual([{
      account_id: 'a-1', card_id: null, date: '2026-05-30', time: null, description: 'Lunch at Som Tam', direction: 'out',
      amount: 35_000, currency: 'THB',
    }]);
    expect(parseAdditions([{ ...ENTRY, time: '23:59:59', card_id: 'c-1' }])[0]).toMatchObject({ time: '23:59:59', card_id: 'c-1' });
    expect(parseAdditions([{ ...ENTRY, description: ` ${'x'.repeat(200)} ` }])[0].description).toHaveLength(200);
  });

  it('refuses a full card number without quoting it', () => {
    const entry = { ...ENTRY, description: 'Refund 4111 1111 1111 1111' };
    expect(refusedField([entry])).toBe('transactions[0].description');
    expect(() => parseAdditions([entry])).toThrow(expect.objectContaining({ message: expect.not.stringContaining('4111') as string }) as Error);
  });
});
