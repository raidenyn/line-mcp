/** Every reader of a corrected payment: the shown values in figures and lists, the own values in the message work. */
/* eslint-disable @typescript-eslint/no-unsafe-member-access -- tool answers, read as in the tests */
import { randomUUID } from 'crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { BANK, accounts, alert, ok, refused, sql, start, startRegex, state, stop, stopRegex, line, ofA, type Args } from './statement-test-support';
import {
  type Body, ADJUST, SECOND, adjust, adjustArgs, change, changing, correct, entryOf, fetchedIds, retemplate, row,
} from './settlement-test-support';

beforeAll(startRegex);
afterAll(stopRegex);

beforeEach(async () => {
  await start(vi.fn<() => Promise<number | null>>().mockResolvedValue(null));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stop();
});

/** One alert; its id. */
async function one(amount = '120.00', more: Parameters<typeof alert>[1] = {}): Promise<string> {
  const before = await fetchedIds();
  alert(amount, more);
  return (await fetchedIds()).find((id) => !before.includes(id))!;
}

const list = async (args: Args = {}): Promise<Body[]> => (await ok('list_transactions', args)).transactions as Body[];
const ids = async (filter: Args = {}, args: Args = {}): Promise<string[]> =>
  (await list({ filter, ...args })).map((found) => found.id as string);
const analyze = (filter: Args = {}, group_by: string[] = []): Promise<Body> => ok('analyze_transactions', { filter, group_by });

/** 120.00 THB of 28 November, corrected to 10.00 USD and 2 December, beside one payment on each of the two days. */
async function moved(rate: number | null = 33.835): Promise<{ id: string; november: string; december: string }> {
  const id = await one('120.00', { date: '2026-11-28' });
  const november = await one('1.00', { date: '2026-11-28' });
  const december = await one('2.00', { date: '2026-12-02' });
  if (rate !== null) {
    sql((db) => db.prepare(`INSERT INTO ledger_fx_rates (owner, date, from_currency, to_currency, rate, asked_at)
      VALUES ('u-alice', '2026-12-02', 'USD', 'THB', ?, 1)`).run(rate));
  }
  await correct(id, { amount: '10.00', currency: 'USD', date: '2026-12-02' });
  return { id, november, december };
}

const NOVEMBER = { date_from: '2026-11-01', date_to: '2026-11-30' };
const DECEMBER = { date_from: '2026-12-01', date_to: '2026-12-31' };

describe('the shown values of a corrected payment', () => {
  it('are in a list by ingest order and by date, also in pages of one', async () => {
    const { id, november, december } = await moved();
    expect(await ids({}, { order: 'ingest' })).toEqual([id, november, december]);
    const dated = await ids({}, { order: 'date' });
    expect(dated[0]).toBe(november);
    expect(dated).toContain(id);
    const seen: string[] = [];
    let cursor: unknown;
    do {
      const answer = await ok('list_transactions', { order: 'date', limit: 1, ...(cursor ? { cursor } : {}) });
      seen.push(...(answer.transactions as Body[]).map((found) => found.id as string));
      cursor = answer.next_cursor;
    } while (cursor);
    expect(seen).toEqual(dated);
  });

  it('are filtered by currency, amount and period', async () => {
    const { id } = await moved();
    expect(await ids({ currency: 'USD', amount_min: '10', amount_max: '10' })).toEqual([id]);
    expect(await ids({ currency: 'THB' })).not.toContain(id);
    expect(await ids(NOVEMBER)).not.toContain(id);
    expect(await ids(DECEMBER)).toContain(id);
  });

  it('are in the summary, the totals and the breakdowns by currency and month', async () => {
    await moved();
    const summary = (await ok('list_transactions', { filter: DECEMBER, include_summary: true })).summary as Body;
    expect(JSON.stringify(summary)).toContain('340.35');
    expect((await analyze(DECEMBER)).total).toMatchObject({ outcome: '340.35', count: 2 });
    expect((await analyze(DECEMBER, ['currency'])).groups).toEqual(expect.arrayContaining([
      expect.objectContaining({ currency: 'USD', outcome: '338.35' }),
    ]));
    const months = (await analyze({ date_from: '2026-11-01', date_to: '2026-12-31' }, ['month'])).groups as Body[];
    expect(months.map((group) => [group.outcome, group.count])).toEqual([['1.00', 1], ['340.35', 2]]);
  });

  it('are in a compared period and its average', async () => {
    await moved();
    const answer = await analyze(DECEMBER);
    expect((answer.total as Body).previous).toMatchObject({ outcome: '1.00', count: 1 });
    expect((answer.total as Body).daily_average).toBeDefined();
  });

  it('count as unvalued in their own currency without a rate', async () => {
    await moved(null);
    expect(((await analyze()).unvalued as Body).totals).toEqual([{ currency: 'USD', count: 1, in: '0.00', out: '10.00' }]);
  });

  it('decide the review start', async () => {
    const id = await one('120.00', { date: '2026-11-28' });
    await accounts({ action: 'update_source', provider: 'line', source_id: 'c-bank', review_from: '2026-12-01' });
    expect(await ids({ needs_review: true })).not.toContain(id);
    await correct(id, { date: '2026-12-02' });
    expect(await ids({ needs_review: true })).toContain(id);
  });

  it('keep the counts of ledger_status', async () => {
    await moved();
    const status = await ok('ledger_status');
    expect((status.sources as Body[])[0].transactions).toMatchObject({ open: 3 });
  });

  it('pair a refund of the corrected amount, which stops fitting after a revert', async () => {
    const paid = await one('120.00');
    const credit = await one('-125.00', { date: '2026-12-20' });
    change(credit, "direction = 'in', amount = 12500");
    await correct(paid, { amount: '125.00' });
    await adjust(paid, 'pair_refund', { refund_id: credit, refund_revision: (await row(credit)).revision });
    expect((await row(paid)).refund_pair).toMatchObject({ fits: true });
    await adjust(paid, 'revert');
    expect((await row(paid)).refund_pair).toMatchObject({ fits: false });
    expect(await row(credit)).toMatchObject({ counts_in_totals: true });
  });

  it('name a possible double of an added purchase', async () => {
    const statementId = await ofA(line('125.00'));
    const { comparison_token: token, items } = await ok('reconcile_transactions', { action: 'compare', statement_id: statementId }) as Body;
    const added = (await ok('add_transactions', {
      statement_id: statementId, comparison_token: token, entries: [{ entry_id: (items as Body[])[0].entry.entry_id }],
      idempotency_key: randomUUID(),
    })).transactions as Body[];
    const id = await one('200.00', { date: '2026-12-08' });
    expect((await row(id)).possible_duplicates).toEqual([]);
    await correct(id, { amount: '125.00', date: '2026-12-10' });
    expect((await row(id)).possible_duplicates).toEqual([added[0].id]);
  });
});

describe('the own values under a correction', () => {
  const answered = async (id: string): Promise<void> => {
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    await ok('classify_transactions', { answers: [{ transaction_id: id, category: 'Food' }] });
  };

  it('make the change log of a read', async () => {
    changing({ amount: '122.00' });
    const [id] = await fetchedIds();
    await correct(id, { amount: '125.00' });
    await retemplate(SECOND);
    const found = (await list({ transaction_ids: [id], include_changes: true }))[0];
    expect((found.changes as Body[]).at(-1)).toMatchObject({
      kind: 'revised', old_values: { amount: '120.00' }, new_values: { amount: '122.00' },
    });
  });

  it('keep the template preview as without the correction', async () => {
    changing({ amount: '122.00' });
    const [id] = await fetchedIds();
    const preview = async (): Promise<unknown> => {
      const template = { name: 'pay', amount_sign: 'debit', pattern: SECOND };
      const report = await ok('manage_templates', { chatMid: BANK, action: 'upsert', template });
      return { ...report, confirm_token: undefined };
    };
    const before = await preview();
    expect(JSON.stringify(before)).toContain('122.00');
    await correct(id, { amount: '125.00' });
    expect(await preview()).toEqual(before);
  });

  it('group a second message of one payment by what the messages say', async () => {
    const first = await one('120.00');
    await correct(first, { amount: '125.00' });
    const [message] = state.held.get('u-alice')!;
    state.held.set('u-alice', [{ ...message, id: randomUUID() }]);
    const second = (await fetchedIds()).find((id) => id !== first)!;
    expect((await row(second)).possible_duplicates).toContain(first);
  });

  it('keep the evidence of an assignment made after a correction', async () => {
    const id = await one('120.00', { account: 'x9999' });
    await correct(id, { amount: '125.00' });
    await adjust(id, 'assign', { card_id: state.cardA });
    expect(await row(id)).toMatchObject({ evidence_changed: false, amount: '125.00', card: { id: state.cardA } });
  });

  it('leave a pending proposal with both of its sets of values', async () => {
    changing({ amount: '122.00' });
    const [id] = await fetchedIds();
    await answered(id);
    await correct(id, { amount: '125.00' });
    await retemplate(SECOND);
    const { correction } = await row(id);
    expect([correction.old_values.amount, correction.new_values.amount]).toEqual(['120.00', '122.00']);
    const error = await refused(ADJUST, adjustArgs(entryOf(id, 'correct', (await row(id)).revision as number, { correction: { amount: '1' } })));
    expect(Object.keys(error.details as Body)).toEqual(['correction_pending']);
  });
});
