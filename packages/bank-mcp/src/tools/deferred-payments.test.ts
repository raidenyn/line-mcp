import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import {
  TOOL, accounts, asOwner, compare, line, ofA, ok, saved, sql, start, startRegex, state, stop, stopRegex,
} from './statement-test-support';
import {
  change, everything, link, removeStatement, row, purchase, type Body,
} from './settlement-test-support';
import { defer, deferringArgs, itemOf, itemsOf, leftOver, refusedDeferral, resolvedBill, undefer, undeferringArgs } from './deferred-test-support';

beforeAll(startRegex);
afterAll(stopRegex);

beforeEach(async () => {
  await start(vi.fn<() => Promise<number | null>>().mockResolvedValue(null));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stop();
});

const closureOf = async (statementId: string): Promise<Body> => (await compare(statementId) as Body).closure as Body;
/** The clock at a day after the later bills. */
const inApril = (): void => { state.now = Date.parse('2027-04-10T05:00:00Z'); };
const january = (entry: Body = line('1.00', 'Fee', { transaction_date: '2027-01-20', posting_date: '2027-01-21' }),
  cardId = state.cardA): Promise<string> => {
  inApril();
  return saved([[cardId, [entry]]], { statement_date: '2027-02-05', period_from: '2027-01-06', period_to: '2027-02-05' });
};
const february = (): Promise<string> => {
  inApril();
  return saved([[state.cardA, [line('1.00', 'Fee', { transaction_date: '2027-02-20', posting_date: '2027-02-21' })]]],
    { statement_date: '2027-03-05', period_from: '2027-02-06', period_to: '2027-03-05' });
};
const reasonsOf = async (statementId: string, id: string): Promise<string[] | undefined> =>
  (await itemOf(statementId, id))?.reasons as string[] | undefined;

describe('deferring a payment', () => {
  it('leaves it listed and counted, and the bill closable', async () => {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId);
    const revision = (await row(id)).revision as number;
    const totals = async (): Promise<unknown> => ((await ok('analyze_transactions', { filter: { period: 'previous_month' } })) as Body).totals;
    const before = await totals();
    const gaps = ((await compare(statementId)) as Body).gaps;
    state.asked.length = 0;
    const args = await deferringArgs(statementId, [id]);
    state.asked.length = 0;

    const answer = await ok(TOOL, args) as Body;

    expect(state.asked).toEqual([]);
    expect(answer).toEqual({
      statement_id: statementId, deferred: [{ transaction_id: id, revision: revision + 1, to: 'next_bill', deferred_at: state.now }],
    });
    const item = (await itemOf(statementId, id))!;
    expect([item.result, item.reasons, item.resolved]).toEqual(['ledger_only', ['deferred'], true]);
    expect(await closureOf(statementId)).toEqual({ closable: true, unresolved: [] });
    expect(await totals()).toEqual(before);
    expect(((await compare(statementId)) as Body).gaps).toEqual(gaps);
    expect((await row(id)).deferrals).toEqual([
      { statement_id: statementId, to: 'next_bill', reason: 'It is on the next bill.', deferred_at: state.now },
    ]);
  });

  it('resolves a payment known only by its account or by none, and no other bill asks for it', async () => {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId, '11.00', { account: 'x9999' });
    await defer(statementId, [id], { to: 'elsewhere' });
    expect(await closureOf(statementId)).toEqual({ closable: true, unresolved: [] });
    expect(await reasonsOf(await january(), id)).toBeUndefined();
  });

  it('changes the token', async () => {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId);
    const before = (await compare(statementId) as Body).comparison_token;
    await defer(statementId, [id]);
    expect((await compare(statementId) as Body).comparison_token).not.toBe(before);
  });

  it('answers a repeat of its key with the stored answer and asks nothing', async () => {
    const { statementId } = await resolvedBill();
    const args = await deferringArgs(statementId, [await leftOver(statementId)]);
    const first = await ok(TOOL, args);
    state.asked.length = 0;
    expect(await ok(TOOL, args)).toEqual(first);
    expect(state.asked).toEqual([]);
  });

  it('shows the step in the history, by the owner', async () => {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId);
    await defer(statementId, [id]);
    const args = await undeferringArgs(statementId, [id]);
    state.asked.length = 0;
    await ok(TOOL, args);
    expect(state.asked).toEqual([]);
    const history = (await row(id)).adjustment_history as Body[];
    expect(history.map(({ operation, actor, reason, evidence, old_values, new_values }) =>
      ({ operation, actor, reason, evidence, old_values, new_values }))).toEqual([
      {
        operation: 'defer', actor: 'owner', reason: 'It is on the next bill.', evidence: `Statement ${statementId}`,
        old_values: { deferred: false, statement_id: statementId, to: 'next_bill' },
        new_values: { deferred: true, statement_id: statementId, to: 'next_bill' },
      },
      {
        operation: 'undefer', actor: 'owner', reason: 'It is on the next bill.', evidence: `Statement ${statementId}`,
        old_values: { deferred: true, statement_id: statementId, to: 'next_bill' },
        new_values: { deferred: false, statement_id: statementId, to: 'next_bill' },
      },
    ]);
  });
});

/** What design 7 refuses, in its order: the arrangement, the reason and what it adds. */
const REFUSALS: Array<[string, (bill: { statementId: string; id: string }) => Promise<{ id: string; more?: Body }>, Body]> = [
  ['stale', async ({ statementId }) => {
    const id = await leftOver(statementId);
    return { id, more: { transactions: [{ transaction_id: id, expected_revision: 9 }] } };
  }, { reason: 'stale', current_revision: 1 }],
  ['under_investigation', async ({ statementId }) => {
    const id = await leftOver(statementId, '49.00');
    await ok(TOOL, {
      action: 'investigate', transaction_id: id, expected_revision: 1, reason: 'r', evidence: 'e', owner_confirmed: true,
      idempotency_key: randomUUID(),
    });
    return { id };
  }, { reason: 'under_investigation', investigation_id: expect.any(String) }],
  ['already_deferred', async ({ statementId }) => {
    const id = await leftOver(statementId);
    await defer(statementId, [id]);
    return { id };
  }, { reason: 'already_deferred', to: 'next_bill' }],
  ['not_ledger_only of a linked payment', async (bill) => ({ id: bill.id }),
    { reason: 'not_ledger_only', result: 'prior_decision', reasons: expect.any(Array) }],
  ['not_ledger_only of a payment that is not listed', async () => ({ id: await purchase('5.00', { date: '2026-10-01' }) }),
    { reason: 'not_ledger_only' }],
  ['unassigned', async ({ statementId }) => ({ id: await leftOver(statementId, '11.00', { account: 'x9999' }) }),
    { reason: 'unassigned' }],
  ['belongs_here', async ({ statementId }) => ({ id: await leftOver(statementId), more: { to: 'elsewhere' } }),
    { reason: 'belongs_here' }],
];

describe('refused deferrals', () => {
  it.each(REFUSALS)('refuses as %s and stores nothing', async (_, arrange, expected) => {
    const bill = await resolvedBill();
    const { id, more } = await arrange(bill);
    const args = await deferringArgs(bill.statementId, [id], more);
    const before = everything();
    const error = await refusedDeferral(args);
    expect(error.details).toEqual({ refused: [{ field: 'transactions[0].transaction_id', transaction_id: id, ...expected }] });
    expect(error.code).toBe('conflict');
    expect(everything()).toEqual(before);
  });

  it('stores nothing when the second payment is refused', async () => {
    const { statementId, id } = await resolvedBill();
    const free = await leftOver(statementId);
    const args = await deferringArgs(statementId, [free, id]);
    const before = everything();
    const error = await refusedDeferral(args);
    expect((error.details.refused as Body[]).map((one) => one.field)).toEqual(['transactions[1].transaction_id']);
    expect(everything()).toEqual(before);
  });

  it('refuses a stale comparison, then a draft, then an unknown payment', async () => {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId);
    const args = await deferringArgs(statementId, [id]);
    expect((await refusedDeferral({ ...args, comparison_token: 'old' })).details).toEqual({ reason: 'stale_comparison' });
    const unknown = await refusedDeferral({ ...args, transactions: [{ transaction_id: 'nobody', expected_revision: 1 }] });
    expect([unknown.code, unknown.details]).toEqual(['not_found', { field: 'transactions[0].transaction_id' }]);
    sql((db) => db.prepare("UPDATE ledger_statements SET state = 'draft' WHERE id = ?").run(statementId));
    const draft = await refusedDeferral(await deferringArgs(statementId, [id]));
    expect(draft.details).toEqual({ reason: 'blocked', blocked_by: ['draft'] });
  });

  it('is private to its owner', async () => {
    const { statementId } = await resolvedBill();
    const args = await deferringArgs(statementId, [await leftOver(statementId)]);
    asOwner('u-bob');
    await ok('manage_accounts', {
      action: 'add_source', provider: 'line', source_id: 'c-other', base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01',
    });
    const after = everything();
    expect((await refusedDeferral(args)).code).toBe('not_found');
    expect(everything()).toEqual(after);
  });
});

describe('taking a deferral back', () => {
  it('ends it and raises the revision, also on a draft', async () => {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId);
    await defer(statementId, [id]);
    sql((db) => db.prepare("UPDATE ledger_statements SET state = 'draft' WHERE id = ?").run(statementId));
    const revision = (await row(id)).revision as number;
    expect(await undefer(statementId, [id])).toEqual({ statement_id: statementId, undeferred: [{ transaction_id: id, revision: revision + 1 }] });
    expect((await row(id)).deferrals).toEqual([]);
  });

  it('refuses as stale and as not_deferred', async () => {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId);
    const args = await undeferringArgs(statementId, [id]);
    expect((await refusedDeferral(args)).details.refused[0].reason).toBe('not_deferred');
    const stale = { ...args, idempotency_key: randomUUID(), transactions: [{ transaction_id: id, expected_revision: 9 }] };
    expect((await refusedDeferral(stale)).details.refused[0]).toMatchObject({ reason: 'stale', current_revision: 1 });
  });
});

describe('the bill that a deferred payment is on', () => {
  async function arranged(): Promise<{ statementId: string; id: string }> {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId, '11.00', { date: '2027-01-04' });
    await defer(statementId, [id]);
    return { statementId, id };
  }

  it('lists it once that bill is saved, and only then', async () => {
    const { id } = await arranged();
    const nextBill = await january();
    expect(await reasonsOf(nextBill, id)).toContain('deferred_here');
    const item = (await itemOf(nextBill, id))!;
    expect([item.result, item.resolved]).toEqual(['ledger_only', false]);
    expect((await closureOf(nextBill)).unresolved).toContainEqual({ code: 'transaction_open', count: 1 });
  });

  it('takes a bill saved in between instead of a later one', async () => {
    const { id } = await arranged();
    const later = await february();
    expect(await reasonsOf(later, id)).toContain('deferred_here');
    const nextBill = await january();
    expect(await reasonsOf(nextBill, id)).toContain('deferred_here');
    expect(await reasonsOf(later, id)).toBeUndefined();
  });

  it('passes a bill of another card only', async () => {
    const { id } = await arranged();
    expect(await reasonsOf(await january(undefined, state.cardB), id)).toBeUndefined();
  });

  it('marks an entry that names it, and the payment can be linked there', async () => {
    const { statementId, id } = await arranged();
    const nextBill = await january(line('11.00', 'Tops', { transaction_date: '2027-01-04', posting_date: '2027-01-07' }));
    const [entry] = await itemsOf(nextBill);
    expect([entry.result, entry.reasons]).toEqual(['matched', expect.arrayContaining(['deferred_here'])]);
    await link(nextBill, id);
    expect((await row(id)).deferrals).toHaveLength(1);
    expect(await reasonsOf(statementId, id)).toEqual(expect.arrayContaining(['deferred']));
    expect((await closureOf(statementId)).closable).toBe(true);
  });

  it('can be deferred again, with both reasons in order', async () => {
    const { id } = await arranged();
    const nextBill = await january();
    await defer(nextBill, [id]);
    expect((await reasonsOf(nextBill, id))!.slice(-2)).toEqual(['deferred_here', 'deferred']);
    const third = await february();
    expect(await reasonsOf(third, id)).toContain('deferred_here');
    expect(await reasonsOf(nextBill, id)).toContain('deferred');
    expect((await closureOf(nextBill)).unresolved.map((one: Body) => one.code)).not.toContain('transaction_open');
  });
});

describe('questions that stay open', () => {
  it('asks for the evidence of a deferred alert whose message names another card', async () => {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId, '11.00', { account: 'x9999' });
    await ok('adjust_transactions', {
      adjustments: [{ transaction_id: id, expected_revision: 1, operation: 'assign', card_id: state.cardA, reason: 'r', evidence: 'e' }],
      idempotency_key: randomUUID(),
    });
    await defer(statementId, [id]);
    change(id, "account_identifier = 'x2222'");
    expect((await closureOf(statementId)).unresolved).toEqual([{ code: 'evidence_changed', count: 1 }]);
    expect((await row(id)).deferrals).toHaveLength(1);
  });

  it('counts only the late alert of an added payment that is deferred', async () => {
    const statementId = await ofA(line('50.00'));
    const { comparison_token, items } = await compare(statementId) as Body;
    await ok('add_transactions', {
      statement_id: statementId, comparison_token, entries: [{ entry_id: items[0].entry.entry_id }], idempotency_key: randomUUID(),
    });
    const late = await leftOver(statementId, '50.00', { merchant: 'Starbucks' });
    await defer(statementId, [late]);
    expect((await closureOf(statementId)).unresolved).toEqual([{ code: 'possible_double', count: 1 }]);
  });
});

describe('the end of a deferral through the tools', () => {
  it('goes with the deferring bill and changes no revision', async () => {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId, '11.00', { date: '2027-01-04' });
    await defer(statementId, [id]);
    const nextBill = await january();
    const { revision } = await row(id);
    await removeStatement(statementId);
    const after = await row(id);
    expect([after.deferrals, after.revision]).toEqual([[], revision]);
    expect(await reasonsOf(nextBill, id)).toBeUndefined();
  });

  it('keeps a payment deferred elsewhere that another bill linked and was then deleted', async () => {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId, '11.00', { account: 'x9999', date: '2027-01-04' });
    await defer(statementId, [id], { to: 'elsewhere' });
    const nextBill = await january(line('11.00', 'Tops', { transaction_date: '2027-01-04', posting_date: '2027-01-07' }));
    await link(nextBill, id);
    await removeStatement(nextBill);
    state.store.bankStatements.deferrals.endChanged('u-alice');
    expect((await row(id)).deferrals).toHaveLength(1);
  });

  it('has its payment listed on a bill of the same account that shares a day', async () => {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId, '11.00', { date: '2027-01-05' });
    await defer(statementId, [id]);
    inApril();
    const shares = await saved([[state.cardA, [line('1.00', 'Fee', { transaction_date: '2027-01-20', posting_date: '2027-01-21' })]]],
      { statement_date: '2027-02-05', period_from: '2027-01-05', period_to: '2027-02-05' });
    expect(await reasonsOf(shares, id)).toContain('deferred_here');
  });

  it('does not reach a bill of another account', async () => {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId, '11.00', { date: '2027-01-04' });
    await defer(statementId, [id]);
    const made = await accounts({ action: 'add_account', provider: 'line', source_id: 'c-bank', name: 'Other' }) as Body;
    inApril();
    const other = await saved([[null, [line('1.00', 'Fee', { transaction_date: '2027-01-20', posting_date: '2027-01-21' })]]],
      { account_id: made.account.id, statement_date: '2027-02-05', period_from: '2027-01-06', period_to: '2027-02-05' });
    expect(await reasonsOf(other, id)).toBeUndefined();
  });
});
