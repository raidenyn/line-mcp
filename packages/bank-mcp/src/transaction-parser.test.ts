import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { matchTemplate, expandUntilBound, type TransactionTemplate } from './transaction-parser';
import { RegexExecutor } from './regex-executor';

let regex: RegexExecutor;
beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(async () => { await regex.close(); });

const UOB_DEBIT_MSG = {
  id: 'm1',
  createdTime: '1749999600000', // 2025-06-15T11:00:00.000Z
  contentType: 0,
  text: 'มีการใช้บัตร UOB-7268 @7-11CHAREONKUNG109YAEK1 241.5 THB วันที่ 15/06 วงเงินคงเหลือใช้ได้ 979,546.00 THB\n\nYou have spent THB 241.5 using UOB card (ending UOB-7268) at @7-11CHAREONKUNG109YAEK1 on 15/06. Available credit: THB 979,546.00',
};

const UOB_TEMPLATES: TransactionTemplate[] = [
  {
    pattern:
      'You have spent (?<original_currency>\\w+) (?<original_amount>[\\d,]+\\.?\\d*) using UOB card \\(ending (?<account>[^)]+)\\) at (?<merchant>.+?) on (?<date>\\d{2}/\\d{2})\\. Available credit: THB (?<balance>[\\d,]+\\.?\\d*)',
    amount_sign: 'debit',
    date_format: 'DD/MM',
  },
];

const PROMO_MSG = {
  id: 'm2',
  createdTime: '1749999600000',
  contentType: 0,
  text: 'UOB Special! Get 10% cashback on all dining this weekend. T&Cs apply.',
};

describe('matchTemplate', () => {
  const match = (text: string, templates: readonly TransactionTemplate[]) => matchTemplate(regex, text, templates);

  it('returns the first template that reads a UOB debit message, with its captures', async () => {
    const found = await match(UOB_DEBIT_MSG.text, UOB_TEMPLATES);
    expect(found!.template).toBe(UOB_TEMPLATES[0]);
    expect(found!.captures).toEqual({
      original_amount: '241.5',
      original_currency: 'THB',
      merchant: '@7-11CHAREONKUNG109YAEK1',
      account: 'UOB-7268',
      balance: '979,546.00',
      date: '15/06',
    });
  });

  it('captures currency and amount from optional groups', async () => {
    const found = await match('FX spend USD 50 (THB 1750) at Starbucks. Balance: THB 50000', [
      {
        pattern:
          'FX spend (?<original_currency>\\w+) (?<original_amount>[\\d.]+) \\((?<currency>\\w+) (?<amount>[\\d.]+)\\) at (?<merchant>.+?)\\. Balance: \\w+ (?<balance>[\\d.]+)',
        amount_sign: 'debit',
      },
    ]);
    expect(found!.captures).toMatchObject({ original_amount: '50', original_currency: 'USD', amount: '1750', currency: 'THB' });
  });

  it('does not return a group the ledger does not know', async () => {
    const found = await match('paid 5 THB for tea', [
      { pattern: 'paid (?<original_amount>\\d+) (?<original_currency>\\w+) for (?<note>\\w+)' },
    ]);
    expect(found!.captures).not.toHaveProperty('note');
  });

  it('returns null for a promotional message', async () => {
    await expect(match(PROMO_MSG.text, UOB_TEMPLATES)).resolves.toBeNull();
  });

  it('returns null when pattern is missing required original_amount group', async () => {
    await expect(match(UOB_DEBIT_MSG.text, [{ pattern: 'spent (?<original_currency>\\w+)' }])).resolves.toBeNull();
  });

  it('returns null when pattern is missing required original_currency group', async () => {
    await expect(match(UOB_DEBIT_MSG.text, [{ pattern: 'spent (?<original_amount>[\\d.]+)' }])).resolves.toBeNull();
  });

  it('rejects an invalid regex pattern with code "invalid"', async () => {
    await expect(match(UOB_DEBIT_MSG.text, [{ pattern: '([invalid' }])).rejects.toMatchObject({ code: 'invalid' });
  });

  it('runs native-JS regex features (lookahead) through the worker', async () => {
    const found = await match('spend 241 THB', [
      { pattern: 'spend (?=\\d)(?<original_amount>\\d+) (?<original_currency>\\w+)' },
    ]);
    expect(found!.captures).toMatchObject({ original_amount: '241', original_currency: 'THB' });
  });

  it('tries subsequent templates when first does not match', async () => {
    const templates: TransactionTemplate[] = [
      { pattern: 'NOMATCH (?<original_amount>[\\d]+) (?<original_currency>\\w+)' },
      ...UOB_TEMPLATES,
    ];
    const found = await match(UOB_DEBIT_MSG.text, templates);
    expect(found!.template).toBe(templates[1]);
  });
});

describe('expandUntilBound', () => {
  it('handles YYYY-MM by expanding to end of month', () => {
    expect(expandUntilBound('2026-06')).toBe('2026-06-31T23:59:59.999Z');
    expect(expandUntilBound('2026-06-15')).toBe('2026-06-15T23:59:59.999Z');
    expect(expandUntilBound('2026-06-15T12:00:00.000Z')).toBe('2026-06-15T12:00:00.000Z');
  });
});
