import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import {
  TOOL, alert, asOwner, close as closeStore, compare, line, ofA, ok, open, refused, saved, sql, start, startRegex, state, stop, stopRegex,
} from './statement-test-support';
import {
  change, closeBill, closedBill, closingArgs, everything, link, purchase, removeStatement, row, statementOf, type Body,
} from './settlement-test-support';
import { defer, deferringArgs, leftOver, resolvedBill, undeferringArgs } from './deferred-test-support';

beforeAll(startRegex);
afterAll(stopRegex);

beforeEach(async () => {
  await start(vi.fn<() => Promise<number | null>>().mockResolvedValue(null));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stop();
});

const rowsOfAll = (): unknown[] => sql((db) => db.prepare('SELECT * FROM ledger_transactions ORDER BY seq').all());
const stateOf = async (statementId: string): Promise<unknown[]> => {
  const { state: now, closed_at, revision } = await statementOf(statementId);
  return [now, closed_at, revision];
};
const refusal = async (args: Record<string, unknown>): Promise<Body> => await refused(TOOL, args) as Body;

describe('closing a statement', () => {
  it('closes a resolved bill and changes no transaction', async () => {
    const { statementId } = await resolvedBill();
    const free = await leftOver(statementId);
    await defer(statementId, [free]);
    const args = await closingArgs(statementId);
    const before = rowsOfAll();

    const answer = await ok(TOOL, args) as Body;

    expect(answer).toEqual({ statement_id: statementId, state: 'reconciled', closed_at: state.now, revision: args.expected_revision as number + 1 });
    expect(rowsOfAll()).toEqual(before);
    await closeStore();
    await open();
    expect(await stateOf(statementId)).toEqual(['reconciled', state.now, answer.revision]);
    const got = await ok(TOOL, { action: 'get', statement_id: statementId }) as Body;
    expect([got.statement.state, got.statement.closed_at]).toEqual(['reconciled', state.now]);
    expect((await compare(statementId) as Body).statement).toMatchObject({ state: 'reconciled', closed_at: state.now });
  });

  it('closes a bill whose informational entry names nothing', async () => {
    const id = await purchase('50.00', { currency: 'THB' });
    const statementId = await ofA(line('50.00'), line('7.00', 'Total of the month', { informational: true }));
    await link(statementId, id);
    expect((await closeBill(statementId)).state).toBe('reconciled');
  });
});

describe('refused closings', () => {
  it('refuses another revision before a stale token', async () => {
    const { statementId } = await resolvedBill();
    const args = await closingArgs(statementId, { expected_revision: 9, comparison_token: 'old' });
    const error = await refusal(args);
    expect([error.code, error.details]).toEqual(['conflict', { current_revision: 1 }]);
  });

  it('refuses a stale token before the judgement', async () => {
    const statementId = await ofA(line('50.00'));
    const error = await refusal(await closingArgs(statementId, { comparison_token: 'old' }));
    expect(error.details).toEqual({ reason: 'stale_comparison' });
  });

  it('refuses a message that came since the comparison', async () => {
    const { statementId } = await resolvedBill();
    const args = await closingArgs(statementId);
    alert('11.00', { merchant: 'Tops' });
    expect((await refusal(args)).details).toEqual({ reason: 'stale_comparison' });
    expect(await stateOf(statementId)).toEqual(['open', null, 1]);
  });

  it('refuses after a fetch that failed', async () => {
    const { statementId } = await resolvedBill();
    const args = await closingArgs(statementId);
    state.lineDown = true;
    const before = await stateOf(statementId);
    expect((await refusal(args)).code).toBe('conflict');
    expect(await stateOf(statementId)).toEqual(before);
  });

  it('names what is open, and stores nothing', async () => {
    const statementId = await ofA(line('50.00'));
    const args = await closingArgs(statementId);
    const entryId = ((await compare(statementId) as Body).items[0].entry.entry_id) as string;
    const before = everything();
    const error = await refusal(args);
    expect(error.code).toBe('conflict');
    expect(error.details).toEqual({
      reason: 'not_closable',
      unresolved: [
        { code: 'entry_open', count: 1, items: [{ entry_id: entryId, transaction_id: null }] },
        { code: 'linked_difference', count: null, items: null },
      ],
    });
    expect(everything()).toEqual(before);
  });

  it('names the statements of an overlap', async () => {
    const { statementId } = await resolvedBill();
    const other = await saved([[state.cardA, [line('1.00', 'Fee', { transaction_date: '2026-12-20', posting_date: '2026-12-21' })]]],
      { statement_date: '2027-01-06', period_to: '2027-01-06' });
    const error = await refusal(await closingArgs(statementId));
    expect(error.details.unresolved).toEqual([{ code: 'overlap', count: null, items: null, statement_ids: [other] }]);
  });

  it('names at most 100 items of a code', async () => {
    const { statementId } = await resolvedBill();
    for (let at = 0; at < 101; at += 1) alert(`${at + 1}.00`, { merchant: `Shop${at}` });
    const error = await refusal(await closingArgs(statementId));
    const [found] = (error.details.unresolved as Body[]).filter((one) => one.code === 'transaction_open');
    expect([found.count, found.items.length]).toEqual([101, 100]);
  });

  it('refuses a closed statement with its time', async () => {
    const { statementId } = await closedBill();
    const before = await stateOf(statementId);
    const error = await refusal(await closingArgs(statementId));
    expect(error.details).toEqual({ reason: 'already_closed', closed_at: state.now });
    expect(await stateOf(statementId)).toEqual(before);
  });

  it('is private to its owner', async () => {
    const { statementId } = await resolvedBill();
    const args = await closingArgs(statementId);
    asOwner('u-bob');
    await ok('manage_accounts', {
      action: 'add_source', provider: 'line', source_id: 'c-other', base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01',
    });
    expect((await refusal(args)).code).toBe('not_found');
  });

  it('is refused with the writes turned off, and asks no source', async () => {
    const { statementId } = await resolvedBill();
    const args = await closingArgs(statementId);
    await closeStore();
    await open({ reconciliationWrites: false });
    state.asked.length = 0;
    expect((await refusal(args)).details).toMatchObject({ reason: 'writes_disabled' });
    expect(state.asked).toEqual([]);
  });
});

describe('closed statement in the other actions', () => {
  const bill = (amount: string): Record<string, unknown> => ({
    account_id: state.bank, statement_date: '2027-01-05', currency: 'THB', period_from: '2026-12-06', period_to: '2027-01-05',
    period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: amount,
    sections: [{ card_id: state.cardA, opening_balance: '0.00', closing_balance: amount, entries: [line(amount)] }],
  });

  it('answers the same content as unchanged, refuses another one, and deletes', async () => {
    const { statementId } = await closedBill();
    const same = await ok(TOOL, { action: 'preview', statement: bill('50.00') }) as Body;
    expect(same.save_as).toBe('unchanged');
    const changed = await ok(TOOL, { action: 'preview', statement: bill('60.00') }) as Body;
    expect([changed.save_as, Boolean(changed.replacement)]).toEqual([null, true]);
    const error = await refusal({
      action: 'save', statement: bill('60.00'), validation_token: 't', statement_id: statementId,
      expected_revision: changed.current_revision, idempotency_key: randomUUID(),
    });
    expect(error.details).toMatchObject({ reason: 'statement_open' });
    expect(error.message).toContain('open or closed');
    await removeStatement(statementId);
    expect(await statementOf(statementId)).toBeUndefined();
  });

  it('stays closed with a staged version, which the comparison names', async () => {
    const { statementId } = await closedBill();
    const preview = await ok(TOOL, { action: 'preview', statement: bill('60.00'), statement_id: statementId }) as Body;
    const staged = await ok(TOOL, {
      action: 'stage', statement: bill('60.00'), statement_id: statementId, expected_revision: preview.current_revision,
      validation_token: preview.replacement.validation_token, idempotency_key: randomUUID(),
    }) as Body;
    expect(await stateOf(statementId)).toEqual(['reconciled', state.now, staged.revision]);
    const comparison = await compare(statementId) as Body;
    expect(comparison.closure.unresolved).toEqual([{ code: 'staged_version', count: null }]);
    await ok(TOOL, {
      action: 'discard', statement_id: statementId, version_id: (await statementOf(statementId)).staged.version_id, expected_revision: staged.revision,
      idempotency_key: randomUUID(),
    });
    expect((await statementOf(statementId)).state).toBe('reconciled');
  });
});

describe('a closing that is repeated or interrupted', () => {
  it('answers a repeated key without a fetch, also after the bill was opened', async () => {
    const { statementId } = await resolvedBill();
    const args = await closingArgs(statementId);
    const first = await ok(TOOL, args);
    change(((await compare(statementId) as Body).items[0].transactions[0].id) as string, 'revision = revision');
    sql((db) => db.prepare("UPDATE ledger_statements SET state = 'open', closed_at = NULL, closed_as = NULL").run());
    state.asked.length = 0;
    expect(await ok(TOOL, args)).toEqual(first);
    expect(state.asked).toEqual([]);
    expect((await statementOf(statementId)).state).toBe('open');
  });

  it('is stored with its answer or not at all', async () => {
    const { statementId } = await resolvedBill();
    const args = await closingArgs(statementId);
    sql((db) => db.exec("CREATE TRIGGER fail_close BEFORE INSERT ON ledger_idempotency BEGIN SELECT RAISE(ABORT, 'stop'); END"));
    await expect(ok(TOOL, args)).rejects.toThrow();
    expect(await stateOf(statementId)).toEqual(['open', null, 1]);
    sql((db) => db.exec('DROP TRIGGER fail_close'));
    expect((await ok(TOOL, args) as Body).state).toBe('reconciled');
  });

  it('keeps the row of the linked payment as it was', async () => {
    const { id } = await closedBill();
    expect((await row(id)).adjustment_history.map((one: Body) => one.operation)).toEqual(['link']);
  });
});

describe('closings and deferrals with the guard off', () => {
  it('ask no source, and a new alert still opens a closed bill', async () => {
    const { statementId } = await resolvedBill();
    const free = await leftOver(statementId);
    await defer(statementId, [free]);
    const args = [
      await deferringArgs(statementId, [free]), await undeferringArgs(statementId, [free]), await closingArgs(statementId),
    ];
    await closeBill(statementId);
    await closeStore();
    await open({ reconciliationWrites: false });
    state.asked.length = 0;
    for (const one of args) expect((await refusal(one)).details).toMatchObject({ reason: 'writes_disabled' });
    expect(state.asked).toEqual([]);
    alert('12.00', { merchant: 'Tops' });
    await ok('list_transactions', {});
    expect((await statementOf(statementId)).reopened.reasons).toEqual(['transaction_open']);
  });
});

describe('the keys and the log of closings and deferrals', () => {
  const historyOf = async (id: string): Promise<string[]> => (await row(id)).adjustment_history.map((one: Body) => one.operation);

  it('answer a repeated key with the stored answer and one history entry, and refuse it with other arguments', async () => {
    const { statementId } = await resolvedBill();
    const free = await leftOver(statementId);
    const twice = async (args: Record<string, unknown>, other: Record<string, unknown>): Promise<void> => {
      const first = await ok(TOOL, args);
      expect(await ok(TOOL, args)).toEqual(first);
      expect((await refusal({ ...args, ...other })).details).toMatchObject({ reason: 'idempotency_key_reused' });
    };
    await twice(await deferringArgs(statementId, [free]), { reason: 'Another.' });
    await twice(await undeferringArgs(statementId, [free]), { reason: 'Another.' });
    expect(await historyOf(free)).toEqual(['defer', 'undefer']);
    await defer(statementId, [free]);
    await twice(await closingArgs(statementId), { expected_revision: 99 });
  });

  it('write no merchant, amount or reason to the log', async () => {
    const logged = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const { statementId, id } = await resolvedBill('4321.00');
    const free = await leftOver(statementId, '8765.00', { merchant: 'Secretshop' });
    await refusal(await closingArgs(statementId));
    await refusal(await deferringArgs(statementId, [free], { reason: 'Hidden motive 4111 1111 1111 1111' }));
    await defer(statementId, [free], { reason: 'Private slip.' });
    await closeBill(statementId);
    await ok('adjust_transactions', {
      adjustments: [{
        transaction_id: id, expected_revision: (await row(id)).revision, operation: 'hide', reason: 'Quiet cause.', evidence: 'e',
      }],
      idempotency_key: randomUUID(),
    });
    expect((await statementOf(statementId)).state).toBe('open');
    expect(logged.mock.calls.map((one) => String(one[0])).join(''))
      .not.toMatch(/motive|Private|Quiet|4111|4321|432100|8765|876500|Secretshop/);
  });
});
