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

/** A checked purchase of 3,485.00 THB, linked to an entry of 100.00 USD billed at 3,495.00 and adopted. */
let purchase: string;
let statement: string;
let entry: string;

const rows = async (args: Body = {}): Promise<Body> => ok('list_transactions', args) as Promise<Body>;
const row = async (id: string): Promise<Body> => ((await rows({ transaction_ids: [id] })).transactions as Body[])[0];
const found = async (filter: Body): Promise<string[]> =>
  ((await rows({ filter })).transactions as Body[]).map((one) => one.id as string);
const analyze = async (args: Body = {}): Promise<Body> => ok('analyze_transactions', args) as Promise<Body>;
const revision = async (id: string): Promise<number> => (await row(id)).revision as number;
const items = async (statementId: string): Promise<Body[]> => ((await compare(statementId)) as Body).items as Body[];

const DECEMBER = { date_from: '2026-12-01', date_to: '2026-12-31' };
const BILL = [line('3495.00', 'Starbucks Silom', { original_amount: '100.00', original_currency: 'USD' })];

function adopt(id: string, amount: number, currency: string): void {
  sql((db) => db.prepare(`UPDATE ledger_transactions
    SET settled_amount = 349500, settled_entry = ?, adopted_amount = ?, adopted_currency = ? WHERE id = ?`)
    .run(entry, amount, currency, id));
}

const undo = (id: string): void => {
  sql((db) => db.prepare(`UPDATE ledger_transactions
    SET settled_amount = NULL, settled_entry = NULL, adopted_amount = NULL, adopted_currency = NULL WHERE id = ?`).run(id));
};

async function link(statementId: string, id: string): Promise<void> {
  const before = await compare(statementId) as Body;
  entry = (before.items as Body[]).find((item) => item.entry !== null)!.entry.entry_id as string;
  await ok(TOOL, {
    action: 'link', statement_id: statementId, comparison_token: before.comparison_token, idempotency_key: randomUUID(),
    links: [{ entry_id: entry, transaction_id: id, owner_confirmed: true, reason: 'mine' }],
  });
}

async function removeStatement(statementId: string): Promise<void> {
  const plan = await ok(TOOL, { action: 'delete', statement_id: statementId }) as Body;
  await ok(TOOL, {
    action: 'delete', statement_id: statementId, confirm_token: plan.confirm_token, expected_revision: plan.current_revision,
    idempotency_key: randomUUID(),
  });
}

const check = (id: string): void => {
  sql((db) => db.prepare("UPDATE ledger_transactions SET state = 'checked' WHERE id = ?").run(id));
};

beforeEach(async () => {
  await start(vi.fn<() => Promise<number | null>>().mockResolvedValue(34.85));
  alert('3485.00');
  purchase = (await fetched())[0].id as string;
  check(purchase);
  statement = await ofA(...BILL);
  await link(statement, purchase);
  adopt(purchase, 10000, 'USD');
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stop();
});

describe('an adopted original is the amount that the transaction shows', () => {
  it('shows it in the row, with the own amount under the settlement', async () => {
    expect(await row(purchase)).toMatchObject({
      amount: '100.00', currency: 'USD', base_amount: '3495.00', rate: null, converted: false,
      settlement: {
        billed_amount: '3495.00', valuation: { base_amount: '3485.00' }, original: { amount: '3485.00', currency: 'THB' },
      },
    });
  });

  it('filters and breaks down by it', async () => {
    const exact = { currency: 'USD', amount_min: '100', amount_max: '100' };
    expect(await found(exact)).toEqual([purchase]);
    expect(await found({ currency: 'THB' })).toEqual([]);
    expect(await found({ has_override: true })).toEqual([purchase]);
    expect((await rows({ filter: DECEMBER })).unvalued).toEqual({ count: 0, totals: [] });
    expect((await analyze({ filter: DECEMBER, group_by: ['currency'] })).groups).toMatchObject([{ currency: 'USD', outcome: '3495.00' }]);
  });

  it('counts no unvalued amount in its own currency', async () => {
    sql((db) => db.prepare('UPDATE ledger_transactions SET base_amount = NULL WHERE id = ?').run(purchase));
    expect((await rows({ filter: DECEMBER })).unvalued).toEqual({ count: 0, totals: [] });
  });

  it('keeps the digits of each currency', async () => {
    adopt(purchase, 700, 'JPY');
    expect(await row(purchase)).toMatchObject({
      amount: '700', currency: 'JPY', settlement: { original: { amount: '3485.00', currency: 'THB' } },
    });
    expect(await found({ currency: 'JPY', amount_min: '700', amount_max: '700' })).toEqual([purchase]);
    expect(await found({ currency: 'JPY', amount_min: '701' })).toEqual([]);
  });

  it('gives it to the comparison of the statement', async () => {
    const [item] = (await items(statement)).filter((one) => one.entry !== null);
    expect(item.transactions[0]).toMatchObject({ amount: '100.00', currency: 'USD', base_amount: '3495.00' });
    expect(item.settlement.difference).toBe('0.00');
  });

  it('matches the bill saved again by it', async () => {
    await removeStatement(statement);
    const again = await ofA(...BILL);
    const [item] = await items(again);
    expect(item).toMatchObject({ result: 'matched', automatic_action: { action: 'link', allowed: true } });
    expect(item.transactions[0]).toMatchObject({ id: purchase, amount: '100.00', currency: 'USD' });
    await link(again, purchase);
    expect((await items(again))[0].automatic_action.action).toBeNull();
  });

  it('is what a pending correction of an adopted purchase is a candidate by', async () => {
    await removeStatement(statement);
    readAgain(purchase, 348000);
    const again = await ofA(...BILL, line('3480.00', 'Starbucks Silom', { transaction_date: '2026-12-13', posting_date: '2026-12-14' }));
    const [dollar, baht] = await items(again);
    expect(dollar.transactions.map((one: Body) => one.id)).toEqual([purchase]);
    expect(baht.transactions.map((one: Body) => one.id)).not.toContain(purchase);
  });
});

async function refund(): Promise<string> {
  alert('-100.00', { currency: 'USD', date: '2026-12-20' });
  const credit = (await fetched()).find((one) => one.date === '2026-12-20')!.id as string;
  sql((db) => db.prepare("UPDATE ledger_transactions SET direction = 'in' WHERE id = ?").run(credit));
  await ok('adjust_transactions', {
    adjustments: [{
      transaction_id: purchase, expected_revision: await revision(purchase), operation: 'pair_refund', refund_id: credit,
      refund_revision: await revision(credit), reason: 'r', evidence: 'e',
    }],
    idempotency_key: randomUUID(),
  });
  return credit;
}

describe('a refund pair of an adopted purchase', () => {
  it('pairs a credit in the original currency and counts neither', async () => {
    const credit = await refund();
    expect((await row(purchase)).refund_pair).toMatchObject({ transaction_id: credit, fits: true });
    expect((await analyze({ filter: DECEMBER })).total).toMatchObject({ outcome: '0.00', income: '0.00' });
  });

  it('keeps the pair and counts both once the adoption is taken back', async () => {
    const credit = await refund();
    undo(purchase);
    expect((await row(purchase)).refund_pair).toMatchObject({ transaction_id: credit, fits: false });
    expect((await row(credit)).refund_pair).toMatchObject({ transaction_id: purchase, fits: false });
    expect((await analyze({ filter: DECEMBER })).total).toMatchObject({ outcome: '3485.00', income: '3485.00' });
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

describe('the own amount stays under an adoption', () => {
  it('proposes nothing when the unchanged message of a checked purchase is read again', async () => {
    const before = await row(purchase);
    readAgain(purchase, 348500);
    expect(await row(purchase)).toEqual(before);
  });

  it('revises the own amount of an open purchase and asks for a review', async () => {
    sql((db) => db.prepare("UPDATE ledger_transactions SET state = 'auto' WHERE id = ?").run(purchase));
    readAgain(purchase, 348000);
    const after = ((await rows({ transaction_ids: [purchase], include_changes: true })).transactions as Body[])[0];
    expect(after).toMatchObject({
      amount: '100.00', currency: 'USD', base_amount: '3495.00', evidence_changed: true, needs_review: true,
      settlement: { original: { amount: '3480.00', currency: 'THB' }, valuation: { base_amount: '3480.00' } },
    });
    const revised = (after.changes as Body[]).find((change) => change.kind === 'revised')!;
    expect([revised.old_values, revised.new_values]).toMatchObject([
      { amount: '3485.00', currency: 'THB' }, { amount: '3480.00', currency: 'THB' },
    ]);
  });

  it('keeps the adopted values when the owner accepts a correction of the own amount', async () => {
    readAgain(purchase, 348000);
    const { correction } = await row(purchase);
    expect(correction).toMatchObject({ old_values: { amount: '3485.00', currency: 'THB' }, new_values: { amount: '3480.00', currency: 'THB' } });
    await ok('classify_transactions', { corrections: [{ correction_id: correction.id, decision: 'accept' }] });
    expect(await row(purchase)).toMatchObject({
      amount: '100.00', currency: 'USD', base_amount: '3495.00', evidence_changed: true, correction: null,
      settlement: { original: { amount: '3480.00', currency: 'THB' } },
    });
  });

  it('asks no rate of its shown currency', async () => {
    const rates = vi.fn<() => Promise<number | null>>().mockResolvedValue(34.85);
    state.rates = rates;
    await fetched();
    await row(purchase);
    expect(rates).not.toHaveBeenCalled();
  });
});
