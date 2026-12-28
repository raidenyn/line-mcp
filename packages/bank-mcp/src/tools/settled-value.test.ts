import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';

import {
  TOOL, alert, compare, fetched, line, ok, ofA, sql, start, startRegex, state, stop, stopRegex,
} from './statement-test-support';
import type { MessageRead } from '../template-store';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

beforeAll(startRegex);
afterAll(stopRegex);

/** A purchase of 100.00 USD and one of 10.00 USD without a value, both settled, and their statement. */
let dollars: string;
let coffee: string;
let statement: string;
let entries: string[];

const rows = async (args: Body = {}): Promise<Body> => ok('list_transactions', args) as Promise<Body>;
const row = async (id: string): Promise<Body> => ((await rows({ transaction_ids: [id] })).transactions as Body[])[0];
const analyze = async (args: Body = {}): Promise<Body> => ok('analyze_transactions', args) as Promise<Body>;

const settle = (id: string, amount: number, entry: string): void => {
  sql((db) => db.prepare('UPDATE ledger_transactions SET settled_amount = ?, settled_entry = ? WHERE id = ?').run(amount, entry, id));
};

const revision = async (id: string): Promise<number> => (await row(id)).revision as number;

async function linkBoth(): Promise<void> {
  const before = await compare(statement) as Body;
  entries = (before.items as Body[]).filter((item) => item.entry !== null).map((item) => item.entry.entry_id as string);
  await ok(TOOL, {
    action: 'link', statement_id: statement, comparison_token: before.comparison_token, idempotency_key: randomUUID(),
    links: [dollars, coffee].map((transaction_id, place) => (
      { entry_id: entries[place], transaction_id, owner_confirmed: true, reason: 'mine' }
    )),
  });
}

beforeEach(async () => {
  await start(vi.fn<() => Promise<number | null>>().mockResolvedValue(34.85));
  alert('100.00', { currency: 'USD' });
  alert('10.00', { currency: 'USD', merchant: 'Kiosk', date: '2026-12-11' });
  [dollars, coffee] = (await fetched()).sort((a, b) => (b.amount as number) - (a.amount as number)).map((one) => one.id as string);
  sql((db) => db.prepare("UPDATE ledger_transactions SET state = 'checked' WHERE id = ?").run(dollars));
  statement = await ofA(
    line('3495.00', 'Starbucks Silom', { original_amount: '100.00', original_currency: 'USD' }),
    line('351.00', 'Kiosk', {
      transaction_date: '2026-12-11', posting_date: '2026-12-12', original_amount: '10.00', original_currency: 'USD',
    }),
  );
  await linkBoth();
  // Every read values what has a stored rate, so the value of the second purchase goes with its rate, only now.
  state.rates = () => Promise.resolve(null);
  sql((db) => {
    db.prepare("DELETE FROM ledger_fx_rates WHERE date = '2026-12-11'").run();
    db.prepare('UPDATE ledger_transactions SET base_amount = NULL, fx_rate = NULL WHERE id = ?').run(coffee);
  });
  settle(dollars, 349500, entries[0]);
  settle(coffee, 35100, entries[1]);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stop();
});

const DECEMBER = { date_from: '2026-12-01', date_to: '2026-12-31' };

describe('a settled amount is the value of its transaction', () => {
  it('shows it in the row, with what lies under it', async () => {
    expect(await row(dollars)).toMatchObject({
      base_amount: '3495.00', rate: null, converted: false,
      settlement: { billed_amount: '3495.00', valuation: { base_amount: '3485.00', rate: '34.85' }, original: null },
    });
    expect(await row(coffee)).toMatchObject({
      base_amount: '351.00', rate: null, converted: false,
      settlement: { billed_amount: '351.00', valuation: { base_amount: null, rate: null }, original: null },
    });
  });

  it('counts it in every figure, and no row as unvalued', async () => {
    const list = await rows({ filter: DECEMBER, include_summary: true });
    expect(list.summary.total.outcome).toBe('3846.00');
    expect(list.unvalued).toEqual({ count: 0, totals: [] });
    const figures = await analyze({ filter: DECEMBER });
    expect(figures).toMatchObject({ unvalued: { count: 0 }, total: { outcome: '3846.00', daily_average: { outcome: '124.06' } } });
    for (const breakdown of ['category', 'month']) {
      expect((await analyze({ filter: DECEMBER, group_by: [breakdown] })).groups).toMatchObject([{ outcome: '3846.00' }]);
    }
    const january = await analyze({ filter: { date_from: '2027-01-01', date_to: '2027-01-31' } });
    expect(january.total.previous.outcome).toBe('3846.00');
  });

  it('gives it to the comparison of the statement', async () => {
    const answer = await compare(statement) as Body;
    const paired = (answer.items as Body[]).filter((item) => item.entry !== null);
    expect(paired.map((item) => item.settlement.difference)).toEqual(['0.00', '0.00']);
    expect(answer.arithmetic.unvalued).toBe(0);
    expect(answer.arithmetic.linked).toEqual(answer.arithmetic.extracted);
  });

  it('counts a lower billed amount as it is, also in the compared period', async () => {
    settle(dollars, 340000, entries[0]);
    expect((await row(dollars)).base_amount).toBe('3400.00');
    expect((await analyze({ filter: DECEMBER })).total.outcome).toBe('3751.00');
    const january = await analyze({ filter: { date_from: '2027-01-01', date_to: '2027-01-31' } });
    expect(january.total.previous.outcome).toBe('3751.00');
  });

  it('cancels a refund pair in a period with both and counts in one with the purchase only', async () => {
    alert('-100.00', { currency: 'USD', date: '2026-12-20' });
    const credit = (await fetched()).find((one) => one.date === '2026-12-20')!.id as string;
    sql((db) => db.prepare("UPDATE ledger_transactions SET direction = 'in' WHERE id = ?").run(credit));
    await ok('adjust_transactions', {
      adjustments: [{
        transaction_id: dollars, expected_revision: await revision(dollars), operation: 'pair_refund', refund_id: credit,
        refund_revision: await revision(credit), reason: 'r', evidence: 'e',
      }],
      idempotency_key: randomUUID(),
    });
    expect((await analyze({ filter: DECEMBER })).total).toMatchObject({ outcome: '351.00', income: '0.00' });
    expect((await analyze({ filter: { date_from: '2026-12-01', date_to: '2026-12-15' } })).total.outcome).toBe('3846.00');
  });
});

/** The message of a transaction, read again with another amount. */
function readAgain(id: string, amount: number): void {
  const record = sql((db) => db.prepare('SELECT id, message_id, created_at_ms, text FROM ledger_messages WHERE transaction_id = ?')
    .get(id) as { id: number; message_id: string; created_at_ms: number; text: string });
  const own = sql((db) => db.prepare(`SELECT amount, currency, direction, date, occurred_at, account_identifier, merchant_code
    FROM ledger_transactions WHERE id = ?`).get(id) as object);
  const owner = state.principal.subject;
  const [source] = state.store.listSources(owner).sources;
  const result = { facts: { ...own, amount }, account: { amount: null, currency: null, balance: null }, reversal: false };
  state.store.publishRefresh(owner, [], [{
    source, message: { id: record.message_id, createdAtMs: record.created_at_ms, text: record.text, imported: false },
    record: record.id, possibleDuplicates: [], result: result as unknown as MessageRead,
  }], [], [], [source]);
}

const changes = async (id: string): Promise<Body[]> =>
  ((await rows({ transaction_ids: [id], include_changes: true })).transactions as Body[])[0].changes as Body[];

describe('what a message or a rate gives stays under a settlement', () => {
  it('proposes nothing when the unchanged message of a checked purchase is read again', async () => {
    readAgain(dollars, 10000);
    expect(await row(dollars)).toMatchObject({ correction: null, base_amount: '3495.00' });
  });

  it('proposes a correction of the values under it when the message of a checked purchase changed', async () => {
    readAgain(dollars, 10100);
    expect((await row(dollars)).correction).toMatchObject({
      old_values: { base_amount: '3485.00', rate: '34.85' }, new_values: { base_amount: '3519.85' },
    });
  });

  it('revises an open one under it, with the change log of what it replaced', async () => {
    sql((db) => db.prepare("UPDATE ledger_transactions SET state = 'auto' WHERE id = ?").run(dollars));
    readAgain(dollars, 10100);
    expect(await row(dollars)).toMatchObject({ base_amount: '3495.00', settlement: { valuation: { base_amount: '3519.85' } } });
    const revised = (await changes(dollars)).find((change) => change.kind === 'revised')!;
    expect([revised.old_values.base_amount, revised.new_values.base_amount]).toEqual(['3485.00', '3519.85']);
  });

  it('takes a late rate under it, with one change', async () => {
    const owner = state.principal.subject;
    const [source] = state.store.listSources(owner).sources;
    state.store.publishRefresh(owner, [], [], [], [{ date: '2026-12-11', currency: 'USD', rate: 34.85 }], [source]);
    expect(await row(coffee)).toMatchObject({
      base_amount: '351.00', rate: null, settlement: { valuation: { base_amount: '348.50', rate: '34.85' } },
    });
    expect((await changes(coffee)).filter((change) => change.kind === 'valued')).toHaveLength(1);
  });
});
