import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';

import {
  type Args, BANK, TOOL, accounts, alert, asOwner, close, compare, fetched, line, ofA, ok, open, refused, saved, setUp, sql, start,
  startRegex, state, stop, stopRegex,
} from './statement-test-support';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

beforeAll(startRegex);
afterAll(stopRegex);

beforeEach(async () => {
  await start(vi.fn<() => Promise<number | null>>().mockResolvedValue(34.85));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stop();
});

const ADJUST = 'adjust_transactions';
const original = (amount: string, currency = 'USD'): Body => ({ original_amount: amount, original_currency: currency });
const abroad = (): Body => line('3495.00', 'Starbucks', original('100.00'));

const row = async (id: string): Promise<Body> =>
  ((await ok('list_transactions', { transaction_ids: [id], include_adjustment_history: true })).transactions as Body[])[0];

const fetchedIds = async (): Promise<string[]> => (await fetched()).map((one) => one.id as string);

/** A purchase of an alert, 100.00 USD unless said otherwise; its id. */
async function purchase(amount = '100.00', more: Parameters<typeof alert>[1] = {}): Promise<string> {
  const before = await fetchedIds();
  alert(amount, { currency: 'USD', ...more });
  return (await fetchedIds()).find((id) => !before.includes(id))!;
}

const entriesOf = async (statementId: string): Promise<{ token: string; items: Body[] }> => {
  const answer = await compare(statementId) as Body;
  return { token: answer.comparison_token as string, items: (answer.items as Body[]).filter((item) => item.entry !== null) };
};

/** Links the entry of a place to a transaction with the owner's yes; the id of the link. */
async function link(statementId: string, transaction: string, place = 0): Promise<string> {
  const { token, items } = await entriesOf(statementId);
  const answer = await ok(TOOL, {
    action: 'link', statement_id: statementId, comparison_token: token, idempotency_key: randomUUID(),
    links: [{ entry_id: items[place].entry.entry_id as string, transaction_id: transaction, owner_confirmed: true, reason: 'mine' }],
  }) as Body;
  return answer.linked[0].link_id as string;
}

interface Linked { id: string; linkId: string; statementId: string }

/** A purchase linked to the one entry of a statement. */
async function linked(entry: Body = abroad(), transaction?: string): Promise<Linked> {
  const id = transaction ?? await purchase();
  const statementId = await ofA(entry);
  return { id, statementId, linkId: await link(statementId, id) };
}

const entryOf = (id: string, operation: string, revision: number, more: Args = {}): Body =>
  ({ transaction_id: id, expected_revision: revision, operation, reason: 'r', evidence: 'e', ...more });

const adjustArgs = (...adjustments: Body[]): Args => ({ adjustments, idempotency_key: randomUUID() });

async function settling({ id, linkId }: Linked, more: Args = {}): Promise<Args> {
  return adjustArgs(entryOf(id, 'set_settlement', (await row(id)).revision as number, { link_id: linkId, ...more }));
}

const settle = async (made: Linked, more: Args = {}): Promise<Body> => ((await ok(ADJUST, await settling(made, more))).adjusted as Body[])[0];
const refusedSettle = async (made: Linked, more: Args = {}): Promise<Body> => refused(ADJUST, await settling(made, more));
const undoing = async (id: string): Promise<Args> => adjustArgs(entryOf(id, 'unset_settlement', (await row(id)).revision as number));
const unsettle = async (id: string): Promise<Body> => ((await ok(ADJUST, await undoing(id))).adjusted as Body[])[0];
const action = async (statementId: string): Promise<Body> => (await entriesOf(statementId)).items[0].automatic_action as Body;
const outcome = async (): Promise<string> => ((await ok('analyze_transactions', {})) as Body).total.outcome as string;
const lists = (error: Body): string[] => Object.keys(error.details as Body);

const change = (id: string, set: string): void => {
  sql((db) => db.prepare(`UPDATE ledger_transactions SET ${set} WHERE id = ?`).run(id));
};

const everything = (): unknown[] => sql((db) => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ledger%' ORDER BY name")
  .pluck().all() as string[]).filter((name) => name !== 'ledger_idempotency').map((name) => db.prepare(`SELECT * FROM ${name}`).all()));

const pendingCorrection = (id: string): void => {
  sql((db) => db.prepare(`
    INSERT INTO ledger_corrections (id, owner, transaction_id, proposed_at, amount, currency, direction, date, account_identifier, merchant_code)
    SELECT 'p-' || id, owner, id, 1, amount, currency, direction, date, account_identifier, merchant_code FROM ledger_transactions WHERE id = ?
  `).run(id));
};

describe('settling a linked purchase', () => {
  it('counts a checked one at the billed amount and keeps what the owner gave it', async () => {
    const id = await purchase();
    await ok('manage_accounts', { action: 'add_source', provider: 'line', source_id: 'c-unused' });
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    await ok('manage_categories', { action: 'add_tag', name: 'Trip' });
    await ok('classify_transactions', {
      answers: [{ transaction_id: id, category: 'Food' }], tags: [{ add: ['Trip'], transaction_ids: [id] }],
      comments: [{ transaction_id: id, text: 'lunch' }],
    });
    const made = await linked(abroad(), id);
    const before = await row(id);
    const answer = await settle(made);
    const settlement = { billed_amount: '3495.00', valuation: { base_amount: '3485.00', rate: '34.85' }, original: null };
    expect(answer).toEqual({
      transaction_id: id, revision: (before.revision as number) + 1, hidden: false, base_amount: '3495.00', rate: null,
      converted: false, settlement,
    });
    expect(await row(id)).toMatchObject({
      base_amount: '3495.00', state: 'checked', category: 'Food', tags: ['Trip'], comment: 'lunch', date: before.date,
    });
    expect(await outcome()).toBe('3495.00');
  });

  it('counts a purchase without a value', async () => {
    state.rates = () => Promise.resolve(null);
    const made = await linked();
    expect((await row(made.id)).base_amount).toBeNull();
    await settle(made);
    expect((await ok('list_transactions', {})).unvalued).toEqual({ count: 0, totals: [] });
    expect(await outcome()).toBe('3495.00');
  });

  it('settles several in one call without the owner', async () => {
    const ids = [await purchase('100.00'), await purchase('10.00', { merchant: 'Kiosk' }), await purchase('1.00', { merchant: 'Bus' })];
    const statementId = await ofA(abroad(), line('351.00', 'Kiosk', original('10.00')), line('35.00', 'Bus', original('1.00')));
    const links = [await link(statementId, ids[0], 0), await link(statementId, ids[1], 1), await link(statementId, ids[2], 2)];
    const entries = await Promise.all(ids.map(async (id, place) =>
      entryOf(id, 'set_settlement', (await row(id)).revision as number, { link_id: links[place] })));
    await ok(ADJUST, adjustArgs(...entries));
    for (const id of ids) expect((await row(id)).adjustment_history.at(-1)).toMatchObject({ operation: 'set_settlement', actor: 'agent' });
    expect((await entriesOf(statementId)).items.map((item) => item.automatic_action.action)).toEqual([null, null, null]);
  });

  it('settles an added purchase at the billed amount of its link', async () => {
    const statementId = await ofA(line('349.50', 'Kiosk', original('10.00')));
    const { token, items } = await entriesOf(statementId);
    const added = await ok('add_transactions', {
      statement_id: statementId, comparison_token: token, entries: [{ entry_id: items[0].entry.entry_id as string }],
      idempotency_key: randomUUID(),
    }) as Body;
    const id = added.transactions[0].id as string;
    // As after a corrected bill: the link is on an entry billed at another amount than the one the row was added with.
    sql((db) => db.prepare('UPDATE ledger_statement_entries SET billed_amount = 35100').run());
    const linkId = (await row(id)).statement_links[0].link_id as string;
    await settle({ id, linkId, statementId });
    expect(await row(id)).toMatchObject({ base_amount: '351.00', settlement: { valuation: { base_amount: '349.50' } } });
  });
});

/** Two purchases linked to the two entries of one statement. */
async function twoLinked(): Promise<[Linked, Linked]> {
  const ids = [await purchase(), await purchase('10.00', { merchant: 'Kiosk' })];
  const statementId = await ofA(abroad(), line('351.00', 'Kiosk', original('10.00')));
  const made = [];
  for (const [place, id] of ids.entries()) made.push({ id, statementId, linkId: await link(statementId, id, place) });
  return made as [Linked, Linked];
}

describe('a settlement and the owner', () => {
  it('keeps the yes of the owner as the actor', async () => {
    const made = await linked();
    await settle(made, { owner_confirmed: true });
    expect((await row(made.id)).adjustment_history.at(-1)).toMatchObject({ actor: 'owner' });
  });

  it('needs the owner for an original in the base currency', async () => {
    alert('1000.00');
    const [id] = await fetchedIds();
    const made = await linked(line('1010.00', 'Starbucks', original('1000.00', 'THB')), id);
    const before = everything();
    const error = await refusedSettle(made);
    expect(error.details.needs_owner).toEqual([
      { field: 'adjustments[0]', transaction_id: id, blocked_by: ['original_in_base'] },
    ]);
    expect(error.action).toContain('owner_confirmed');
    expect(everything()).toEqual(before);
    await settle(made, { owner_confirmed: true });
    expect(await row(id)).toMatchObject({ base_amount: '1010.00', amount: '1000.00' });
  });

  it('needs the owner for an entry without an original', async () => {
    const made = await linked(line('3495.00', 'Starbucks'));
    expect((await refusedSettle(made)).details.needs_owner[0].blocked_by).toEqual(['original_missing']);
    await settle(made, { owner_confirmed: true });
  });

  it('needs the owner when the chat cannot be read', async () => {
    const made = await linked();
    state.lineDown = true;
    expect((await refusedSettle(made)).details.needs_owner[0].blocked_by).toContain('refresh_failed');
    await settle(made, { owner_confirmed: true });
  });

  it('takes the message of now as the evidence of a confirmed one', async () => {
    const made = await linked();
    change(made.id, "date = '2026-12-20'");
    expect((await refusedSettle(made)).details.needs_owner[0].blocked_by).toEqual(['evidence_changed']);
    await settle(made, { owner_confirmed: true });
    expect((await row(made.id)).evidence_changed).toBe(false);
  });

  it('goes on reporting a message that names another card', async () => {
    const made = await linked();
    change(made.id, "account_identifier = 'x2222'");
    await settle(made, { owner_confirmed: true });
    expect((await row(made.id)).evidence_changed).toBe(true);
  });

  it('settles a refund from abroad', async () => {
    const id = await purchase();
    change(id, "direction = 'in'");
    const made = await linked(line('3495.00', 'Starbucks', { direction: 'credit', ...original('100.00') }), id);
    await settle(made);
    const total = ((await ok('analyze_transactions', {})) as Body).total;
    expect(total).toMatchObject({ income: '3495.00', outcome: '0.00' });
    expect((await row(id)).direction).toBe('in');
  });
});

describe('refuses a settlement', () => {
  const expectRefusal = async (made: Linked, list: string, args: Args): Promise<void> => {
    const before = everything();
    const error = await refused(ADJUST, args);
    expect(error.code).toBe('conflict');
    expect(lists(error)).toEqual([list]);
    expect(everything()).toEqual(before);
  };
  const wrong = { link_id: 'nobody' };

  it.each<[string, string, (made: Linked) => void | Promise<void>, Args, number]>([
    ['another revision before another link', 'stale', () => {}, wrong, 7],
    ['another link before hidden', 'not_linked', ({ id }) => change(id, 'hidden = 1'), wrong, 0],
    ['hidden before marked', 'hidden', ({ id }) => change(id, 'hidden = 1, duplicate_of = id'), {}, 0],
    ['marked before the billed amount', 'marked_duplicate', ({ id }) => change(id, 'duplicate_of = id, base_amount = 349500'), {}, 0],
    ['the billed amount before another original', 'no_change', ({ id }) => change(id, 'amount = 10100, base_amount = 349500'), {}, 0],
    ['another original before a correction', 'not_settleable', ({ id }) => { change(id, 'amount = 10100'); pendingCorrection(id); }, {}, 0],
    ['a correction before the owner', 'blocked', ({ id }) => { pendingCorrection(id); change(id, "date = '2026-11-01'"); }, {}, 0],
  ])('%s', async (_, list, prepare, more, revision) => {
    const made = await linked();
    await prepare(made);
    const args = adjustArgs(entryOf(made.id, 'set_settlement', revision || (await row(made.id)).revision as number, {
      link_id: made.linkId, ...more,
    }));
    await expectRefusal(made, list, args);
  });

  it.each<[string, (made: Linked) => unknown]>([
    ['correction_pending', ({ id }) => pendingCorrection(id)],
    ['overlap', () => saved([[state.cardA, [line('70.00', 'Grocer', { transaction_date: '2026-12-06', posting_date: '2026-12-06' })]]], {
      statement_date: '2026-12-06', period_from: '2026-11-06', period_to: '2026-12-06',
    })],
    ['draft', ({ statementId }) => sql((db) => db.prepare("UPDATE ledger_statements SET state = 'draft' WHERE id = ?").run(statementId))],
  ])('for everyone with %s', async (code, block) => {
    const made = await linked();
    await block(made);
    expect((await refusedSettle(made, { owner_confirmed: true })).details.blocked[0].blocked_by).toEqual([code]);
  });

  it('whole, with a stale one beside a good one', async () => {
    const [good, second] = await twoLinked();
    const before = everything();
    const error = await refused(ADJUST, adjustArgs(
      entryOf(good.id, 'set_settlement', (await row(good.id)).revision as number, { link_id: good.linkId }),
      entryOf(second.id, 'set_settlement', 9, { link_id: second.linkId }),
    ));
    expect(error.details.stale).toEqual([{ field: 'adjustments[1]', transaction_id: second.id, current_revision: expect.any(Number) }]);
    expect(everything()).toEqual(before);
  });

  it('that is made already', async () => {
    const made = await linked();
    await settle(made);
    expect((await refusedSettle(made)).details.no_change).toEqual([
      { field: 'adjustments[0]', transaction_id: made.id, billed_amount: '3495.00' },
    ]);
  });

  it.each<[string, (made: Linked) => void]>([
    ['another original amount', ({ id }) => change(id, 'amount = 10100')],
    ['another foreign currency', ({ id }) => change(id, "currency = 'EUR'")],
    ['a baht alert', ({ id }) => change(id, "currency = 'THB', amount = 348000")],
  ])('with %s, also with the yes of the owner', async (name, prepare) => {
    const made = await linked();
    prepare(made);
    const error = await refusedSettle(made, { owner_confirmed: true });
    expect(error.details.not_settleable[0].because).toBe(name === 'another original amount' ? 'amount_differs' : 'currency_differs');
  });

  it('with a link of another transaction, an ended one or an id that nobody has, all alike', async () => {
    const [made, other] = await twoLinked();
    const nobody = (await refusedSettle({ ...made, linkId: 'nobody' })).details.not_linked;
    expect(nobody).toEqual([{ field: 'adjustments[0]', transaction_id: made.id }]);
    expect((await refusedSettle({ ...made, linkId: other.linkId })).details.not_linked).toEqual(nobody);
    await ok(TOOL, {
      action: 'unlink', statement_id: made.statementId, comparison_token: (await entriesOf(made.statementId)).token,
      link_id: made.linkId, expected_revision: 1, reason: 'no', idempotency_key: randomUUID(),
    });
    expect((await refusedSettle(made)).details.not_linked).toEqual(nobody);
  });
});

describe('messages before a settlement', () => {
  it('asks the source of the transaction once and refuses what changed since', async () => {
    state.rates = () => Promise.resolve(null);
    const made = await linked();
    const args = await settling(made);
    state.now += 3_600_000;
    state.rates = () => Promise.resolve(34.85);
    state.asked = [];
    expect(lists(await refused(ADJUST, args))).toEqual(['stale']);
    expect([...new Set(state.asked)]).toEqual([BANK]);
    expect((await row(made.id)).settlement).toBeNull();
  });

  it('asks each source of a call once', async () => {
    const first = await linked();
    await ok('manage_accounts', { action: 'add_source', provider: 'line', source_id: 'c-other' });
    const { account } = await accounts({ action: 'add_account', provider: 'line', source_id: 'c-other', name: 'Other' }) as Body;
    const added = await ok('add_transactions', {
      transactions: [{ account_id: account.id, date: '2026-12-10', description: 'Kiosk', direction: 'out', amount: '10.00', currency: 'USD' }],
      idempotency_key: randomUUID(),
    }) as Body;
    const id = added.transactions[0].id as string;
    const statementId = await saved([[null, [line('351.00', 'Kiosk', original('10.00'))]]], { account_id: account.id });
    const second = { id, statementId, linkId: await link(statementId, id) };
    const entries = [first, second].map(async (made) =>
      entryOf(made.id, 'set_settlement', (await row(made.id)).revision as number, { link_id: made.linkId, owner_confirmed: true }));
    const args = adjustArgs(...await Promise.all(entries));
    state.asked = [];
    await ok(ADJUST, args);
    expect([...new Set(state.asked)].sort()).toEqual([BANK, 'c-other']);
  });

  it('asks no source for another operation', async () => {
    const made = await linked();
    await settle(made);
    const takeBack = await undoing(made.id);
    state.asked = [];
    await ok(ADJUST, takeBack);
    expect(state.asked).toEqual([]);
  });

  it('returns the stored answer of a repeated key without a fetch', async () => {
    const made = await linked();
    const args = await settling(made);
    const first = await ok(ADJUST, args);
    await unsettle(made.id);
    state.asked = [];
    expect(await ok(ADJUST, args)).toEqual(first);
    expect(state.asked).toEqual([]);
    expect((await row(made.id)).settlement).toBeNull();
  });

  it('refuses both before a fetch when the writes are off, but returns a stored answer', async () => {
    const made = await linked();
    const args = await settling(made);
    const first = await ok(ADJUST, args);
    const takeBack = await undoing(made.id);
    const again = await settling(made);
    await close();
    await open({ reconciliationWrites: false });
    state.asked = [];
    for (const call of [again, takeBack]) {
      expect((await refused(ADJUST, call)).details.reason).toBe('writes_disabled');
    }
    expect(await ok(ADJUST, args)).toEqual(first);
    expect(state.asked).toEqual([]);
  });
});

describe('takes a settlement back', () => {
  it('leaves the link and the day, and the totals as before', async () => {
    const made = await linked();
    const before = await row(made.id);
    await settle(made);
    const answer = await unsettle(made.id);
    expect(answer).toMatchObject({ base_amount: '3485.00', rate: '34.85', converted: true, settlement: null });
    const after = await row(made.id);
    expect(after).toMatchObject({ date: before.date, statement_links: before.statement_links });
    expect(await outcome()).toBe('3485.00');
    expect(after.adjustment_history.at(-1)).toMatchObject({ operation: 'unset_settlement', actor: 'owner' });
  });

  it('keeps the history of both, with the values and the entry', async () => {
    const made = await linked();
    await settle(made);
    await unsettle(made.id);
    const history = (await row(made.id)).adjustment_history as Body[];
    const entry = (await entriesOf(made.statementId)).items[0].entry.entry_id as string;
    const plain = { base_amount: '3485.00', rate: '34.85', settled_entry: null };
    const settled = { base_amount: '3495.00', rate: null, settled_entry: entry };
    expect(history.at(-2)).toMatchObject({ actor: 'agent', old_values: plain, new_values: settled, reason: 'r', evidence: 'e' });
    expect(history.at(-1)).toMatchObject({ actor: 'owner', old_values: settled, new_values: plain });
    expect(history[0].old_values).not.toHaveProperty('base_amount');
  });

  it('gives the value of a rate that came while it was settled or after', async () => {
    state.rates = () => Promise.resolve(null);
    const made = await linked();
    await settle(made);
    state.now += 3_600_000;
    state.rates = () => Promise.resolve(34.85);
    await unsettle(made.id);
    expect(await row(made.id)).toMatchObject({ base_amount: '3485.00', rate: '34.85' });
  });

  it('refuses what has no settlement', async () => {
    const made = await linked();
    expect((await refused(ADJUST, await undoing(made.id))).details.no_change).toEqual([
      { field: 'adjustments[0]', transaction_id: made.id },
    ]);
  });

  it('remembers it until the owner confirms one, and again after the next', async () => {
    const made = await linked();
    await settle(made);
    await unsettle(made.id);
    expect(await action(made.statementId)).toMatchObject({ allowed: false, blocked_by: ['settlement_reversed'] });
    expect((await refusedSettle(made)).details.needs_owner[0].blocked_by).toEqual(['settlement_reversed']);
    await settle(made, { owner_confirmed: true });
    expect((await action(made.statementId)).action).toBeNull();
    await unsettle(made.id);
    await settle(made, { owner_confirmed: true });
    expect((await action(made.statementId)).action).toBeNull();
  });

  it('forgets it when the link ends', async () => {
    const made = await linked();
    await settle(made);
    await unsettle(made.id);
    await ok(TOOL, {
      action: 'unlink', statement_id: made.statementId, comparison_token: (await entriesOf(made.statementId)).token,
      link_id: made.linkId, expected_revision: 1, reason: 'no', idempotency_key: randomUUID(),
    });
    await link(made.statementId, made.id);
    expect(await action(made.statementId)).toEqual({ action: 'settle', allowed: true, blocked_by: [] });
  });

  it('takes a settlement off a hidden and a marked row', async () => {
    const added = await ok('add_transactions', {
      transactions: [{
        account_id: state.bank, card_id: state.cardA, date: '2026-12-10', description: 'Kiosk', direction: 'out', amount: '100.00', currency: 'USD',
      }],
      idempotency_key: randomUUID(),
    }) as Body;
    const id = added.transactions[0].id as string;
    const made = await linked(abroad(), id);
    await settle(made);
    const hide = async (operation: string): Promise<Body> => ok(ADJUST, adjustArgs(entryOf(id, operation, (await row(id)).revision as number)));
    await hide('hide');
    expect(await outcome()).toBe('0.00');
    await hide('restore');
    expect((await row(id)).base_amount).toBe('3495.00');
    await hide('hide');
    await unsettle(id);
    change(id, 'hidden = 0, duplicate_of = id, settled_amount = 349500, settled_entry = \'e\'');
    expect((await unsettle(id)).settlement).toBeNull();
  });

  it('settles two of one bill with different actors', async () => {
    const id = await purchase('100.00');
    const other = await purchase('10.00', { merchant: 'Kiosk' });
    const statementId = await ofA(abroad(), line('351.00', 'Kiosk'));
    const links = [await link(statementId, id, 0), await link(statementId, other, 1)];
    const revisions = [(await row(id)).revision as number, (await row(other)).revision as number];
    const answer = await ok(ADJUST, adjustArgs(
      entryOf(id, 'set_settlement', revisions[0], { link_id: links[0] }),
      entryOf(other, 'set_settlement', revisions[1], { link_id: links[1], owner_confirmed: true }),
    )) as Body;
    expect(answer.adjusted.map((one: Body) => one.revision)).toEqual(revisions.map((revision) => revision + 1));
    expect((await row(id)).adjustment_history.at(-1).actor).toBe('agent');
    expect((await row(other)).adjustment_history.at(-1).actor).toBe('owner');
  });
});

describe('invalid and private settlements', () => {
  it.each<[string, Body, string]>([
    ['no link_id', { operation: 'set_settlement' }, 'link_id'],
    ['an amount', { operation: 'set_settlement', link_id: 'l', billed_amount: '1.00' }, 'billed_amount'],
    ['a link_id to take back', { operation: 'unset_settlement', link_id: 'l' }, 'link_id'],
    ['a text as the yes', { operation: 'set_settlement', link_id: 'l', owner_confirmed: 'yes' }, 'owner_confirmed'],
  ])('refuses %s before a fetch', async (_, entry, field) => {
    const id = await purchase();
    state.asked = [];
    const error = await refused(ADJUST, adjustArgs({ ...entryOf(id, 'x', 1), ...entry }));
    expect(error).toMatchObject({ code: 'invalid_argument', details: { field: `adjustments[0].${field}` } });
    expect(state.asked).toEqual([]);
  });

  it('does not find the transaction of another owner, and fetches nothing', async () => {
    const made = await linked();
    const calls = [await settling(made), adjustArgs(entryOf(made.id, 'unset_settlement', 1))];
    const ofAlice = (): unknown[] => ['ledger_transactions', 'ledger_adjustments', 'ledger_statement_matches']
      .map((name) => sql((db) => db.prepare(`SELECT * FROM ${name} WHERE owner = 'u-alice'`).all()));
    const before = ofAlice();
    asOwner('u-bob');
    await setUp();
    state.asked = [];
    for (const call of calls) expect((await refused(ADJUST, call)).code).toBe('not_found');
    expect(state.asked).toEqual([]);
    expect(ofAlice()).toEqual(before);
  });

  it('fetches nothing for a call that also takes back the settlement of an unknown transaction', async () => {
    const made = await linked();
    const [first] = ((await settling(made)).adjustments as Body[]);
    state.asked = [];
    const args = adjustArgs(first, entryOf(randomUUID(), 'unset_settlement', 1));
    expect((await refused(ADJUST, args)).code).toBe('not_found');
    expect(state.asked).toEqual([]);
  });
});

/** The 3495.00 purchase, linked and settled. */
async function settledPurchase(entry: Body = abroad()): Promise<Linked> {
  const made = await linked(entry);
  await settle(made, { owner_confirmed: true });
  return made;
}

/** Stages a corrected bill of card A over a statement and reviews it. */
async function corrected(statementId: string, ...entries: Body[]): Promise<Body> {
  const total = entries.reduce((sum, entry) => sum + Number(entry.billed_amount), 0).toFixed(2);
  const statement = {
    account_id: state.bank, statement_date: '2027-01-05', currency: 'THB', period_from: '2026-12-06', period_to: '2027-01-05',
    period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: total,
    sections: [{ card_id: state.cardA, opening_balance: '0.00', closing_balance: total, entries }],
  };
  const preview = await ok(TOOL, { action: 'preview', statement, statement_id: statementId }) as Body;
  await ok(TOOL, {
    action: 'stage', statement, statement_id: statementId, expected_revision: preview.current_revision,
    validation_token: preview.replacement.validation_token, idempotency_key: randomUUID(),
  });
  return ok(TOOL, { action: 'activate', statement_id: statementId }) as Promise<Body>;
}

const linkItem = (found: Body): Body => (found.items as Body[]).find((item) => item.link_id !== undefined)!;

/** Puts the version of a review in force, moving the link to the first candidate, or dropping it. */
async function activate(found: Body, drop = false): Promise<Body> {
  const item = linkItem(found);
  const decision = drop ? { link_id: item.link_id, drop: true } : { link_id: item.link_id, entry_id: item.candidates[0].entry_id };
  return ok(TOOL, {
    action: 'activate', statement_id: found.statement_id, confirm_token: found.confirm_token, expected_revision: found.current_revision,
    reason: 'The bank sent a corrected bill.', decisions: [decision], idempotency_key: randomUUID(),
  }) as Promise<Body>;
}

const billed = (amount: string): Body => line(amount, 'Starbucks', original('100.00'));
const lastEntry = async (id: string): Promise<Body> => ((await row(id)).adjustment_history as Body[]).at(-1)!;

async function unlinkAfter(statementId: string, id: string): Promise<void> {
  const [found] = (await row(id)).statement_links as Body[];
  await ok(TOOL, {
    action: 'unlink', statement_id: statementId, comparison_token: (await entriesOf(statementId)).token, link_id: found.link_id,
    expected_revision: found.revision, reason: 'no', idempotency_key: randomUUID(),
  });
}

describe('a settlement and a corrected bill', () => {
  it('follows the move to the new billed amount, and an unlink gives back the first value', async () => {
    const made = await settledPurchase();
    const answer = await activate(await corrected(made.statementId, billed('3500.00')));
    expect(answer.moved).toMatchObject([{ base_amount: '3500.00', converted: false, settlement: { billed_amount: '3500.00' } }]);
    expect(await lastEntry(made.id)).toMatchObject({
      operation: 'relink', old_values: { base_amount: '3495.00' }, new_values: { base_amount: '3500.00' },
    });
    await unlinkAfter(made.statementId, made.id);
    expect(await row(made.id)).toMatchObject({ base_amount: '3485.00', settlement: null });
    expect(await lastEntry(made.id)).toMatchObject({ operation: 'unlink', old_values: { base_amount: '3500.00' } });
  });

  it('follows a move of an original in the base currency', async () => {
    alert('1000.00');
    const [id] = await fetchedIds();
    const entry = (amount: string): Body => line(amount, 'Starbucks', original('1000.00', 'THB'));
    const made = await linked(entry('1010.00'), id);
    await settle(made, { owner_confirmed: true });
    await activate(await corrected(made.statementId, entry('1012.00')));
    expect((await row(id)).base_amount).toBe('1012.00');
  });

  it('goes when the new entry prints no original', async () => {
    const made = await settledPurchase();
    const answer = await activate(await corrected(made.statementId, line('3500.00', 'Starbucks')));
    expect(answer.moved).toMatchObject([{ base_amount: '3485.00', settlement: null }]);
    expect(await action(made.statementId)).toMatchObject({ action: 'settle', blocked_by: ['original_missing'] });
  });

  it('stays with a kept link', async () => {
    const made = await settledPurchase();
    const before = await row(made.id);
    const found = await corrected(made.statementId, abroad(), line('10.00', 'Kiosk'));
    await ok(TOOL, {
      action: 'activate', statement_id: found.statement_id, confirm_token: found.confirm_token,
      expected_revision: found.current_revision, reason: 'r', idempotency_key: randomUUID(),
    });
    const after = await row(made.id);
    expect([after.revision, after.base_amount, after.adjustment_history]).toEqual([
      before.revision, '3495.00', before.adjustment_history,
    ]);
    expect((await action(made.statementId)).action).toBeNull();
  });

  it('is still remembered as taken back after a move', async () => {
    const made = await settledPurchase();
    await unsettle(made.id);
    await activate(await corrected(made.statementId, billed('3500.00')));
    expect(await action(made.statementId)).toMatchObject({ allowed: false, blocked_by: ['settlement_reversed'] });
    const [{ link_id: linkId }] = (await row(made.id)).statement_links as Body[];
    expect((await refusedSettle({ ...made, linkId: linkId as string })).details.needs_owner[0].blocked_by)
      .toEqual(['settlement_reversed']);
  });

  it('gives the value of before for a dropped link', async () => {
    const made = await settledPurchase();
    const answer = await activate(await corrected(made.statementId, billed('3500.00')), true);
    expect(answer.dropped).toMatchObject([{ base_amount: '3485.00', rate: '34.85', settlement: null }]);
    expect(await lastEntry(made.id)).toMatchObject({
      operation: 'unlink', old_values: { base_amount: '3495.00' }, new_values: { base_amount: '3485.00', settled_entry: null },
    });
  });
});

/** Deletes a statement; the answer of the first call. */
async function removeStatement(statementId: string): Promise<Body> {
  const plan = await ok(TOOL, { action: 'delete', statement_id: statementId }) as Body;
  await ok(TOOL, {
    action: 'delete', statement_id: statementId, confirm_token: plan.confirm_token, expected_revision: plan.current_revision,
    idempotency_key: randomUUID(),
  });
  return plan;
}

const revert = async (...ids: string[]): Promise<Body[]> => (await ok(ADJUST, adjustArgs(...await Promise.all(ids.map(async (id) =>
  entryOf(id, 'revert', (await row(id)).revision as number)))))).adjusted as Body[];

describe('a settlement after a deletion', () => {
  it('stays, is told by the warning, and goes with a revert', async () => {
    const made = await settledPurchase();
    const plan = await removeStatement(made.statementId);
    expect(plan.warnings.at(-1)).toContain('settlement');
    expect(await row(made.id)).toMatchObject({ base_amount: '3495.00', settlement: { billed_amount: '3495.00' } });
    expect(await outcome()).toBe('3495.00');
    const [answer] = await revert(made.id);
    expect(answer).toMatchObject({ base_amount: '3485.00', rate: '34.85', converted: true, settlement: null });
    expect(await row(made.id)).toMatchObject({ evidence_changed: false, settlement: null });
    expect(await lastEntry(made.id)).toMatchObject({ operation: 'revert', old_values: { base_amount: '3495.00' } });
  });

  it('gives the four fields only to the reverted row that was settled', async () => {
    const [settledOne, dated] = await twoLinked();
    await settle(settledOne);
    await removeStatement(settledOne.statementId);
    const [first, second] = await revert(settledOne.id, dated.id);
    expect(first).toHaveProperty('settlement', null);
    for (const field of ['base_amount', 'rate', 'converted', 'settlement']) expect(second).not.toHaveProperty(field);
  });

  it('keeps the evidence of a link that set nothing', async () => {
    const made = await settledPurchase({ ...abroad(), transaction_date: undefined, posting_date: '2026-12-10' });
    await removeStatement(made.statementId);
    change(made.id, 'amount = 10100');
    expect(await row(made.id)).toMatchObject({ evidence_changed: true, needs_review: true });
    await revert(made.id);
    expect((await row(made.id)).evidence_changed).toBe(false);
  });

  it('gives no evidence to a row whose settlement was taken back before the second deletion', async () => {
    const posted = { ...abroad(), transaction_date: undefined, posting_date: '2026-12-10' };
    const made = await settledPurchase(posted);
    await removeStatement(made.statementId);
    const again = await ofA(posted);
    await link(again, made.id);
    await unsettle(made.id);
    await removeStatement(again);
    change(made.id, 'amount = 10100');
    expect((await row(made.id)).evidence_changed).toBe(false);
  });

  it('offers nothing for the same bill saved again, and an unlink keeps it', async () => {
    const made = await settledPurchase();
    await removeStatement(made.statementId);
    const again = await ofA(abroad());
    await link(again, made.id);
    expect((await action(again)).action).toBeNull();
    await unlinkAfter(again, made.id);
    expect((await row(made.id)).base_amount).toBe('3495.00');
  });

  it('adds no money value to the history of a pair that was never settled', async () => {
    const made = await linked();
    await unlinkAfter(made.statementId, made.id);
    for (const entry of (await row(made.id)).adjustment_history as Body[]) {
      expect(Object.keys({ ...entry.old_values, ...entry.new_values }).sort())
        .toEqual(['account_id', 'card_id', 'date', 'linked', 'occurred_at']);
    }
  });
});
