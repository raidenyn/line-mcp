import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFacts } from './ledger/facts';
import { getPreset } from './preset-store';
import { RegexExecutor } from './regex-executor';
import { matchTemplate } from './transaction-parser';

const AT = Date.parse('2026-12-01T03:00:12Z');
const OUT = 'รายการเงินออก 1,100.50 บาท จากบัญชี X-0000 วันที่ 01/12/2026 @10:00';
const IN = 'รายการเงินเข้า 1,100.50 บาท เข้าบัญชี X-0000 วันที่ 01/12/2026 @10:00';
const BALANCE = ' ยอดเงินที่ใช้ได้ 2,000.00 บาท';
const MERCHANT = '\nรายการ DSC-Top-Up EXAMPLE';

describe('preset scb, debit and credit notices', () => {
  const { templates, currency_aliases: aliases } = getPreset('scb')!;
  let regex: RegexExecutor;
  beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
  afterAll(async () => { await regex.close(); });

  it.each([
    ['debit', `[${OUT}${BALANCE}]`, 'out', '2000', null],
    ['debit of a card', `[${OUT}${BALANCE}]${MERCHANT}`, 'out', '2000', 'DSC-Top-Up EXAMPLE'],
    ['debit without a balance', `[${OUT}]`, 'out', null, null],
    ['debit of a card without a balance', `[${OUT}]${MERCHANT}`, 'out', null, 'DSC-Top-Up EXAMPLE'],
    ['credit', `[${IN}${BALANCE}]`, 'in', '2000', null],
    ['credit of a card', `[${IN}${BALANCE}]${MERCHANT}`, 'in', '2000', 'DSC-Top-Up EXAMPLE'],
    ['credit without a balance', `[${IN}]`, 'in', null, null],
  ])('reads a %s with one template', async (_name, text, direction, balance, merchant) => {
    const matches = await Promise.all(templates.map((template) => matchTemplate(regex, text, [template])));
    const [match, ...others] = matches.filter((found) => found !== null);
    expect(others).toEqual([]);
    const read = readFacts(match, aliases, AT, 'Asia/Bangkok')!;
    expect(read.facts).toEqual({
      amount: 110_050, currency: 'THB', direction, date: '2026-12-01', occurred_at: null,
      account_identifier: 'X-0000', merchant_code: merchant,
    });
    expect(read.account.balance === null ? null : String(Number(read.account.balance))).toBe(balance);
  });
});
