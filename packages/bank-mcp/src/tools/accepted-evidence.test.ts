/** Accepting the changed message of a decided transaction, through the tools. */
/* eslint-disable @typescript-eslint/no-unsafe-member-access -- tool answers, read as in the tests */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  accounts, alert, ofA, ok, refused, saved, start, startRegex, state, stop, stopRegex, sql, line, TOOL, type Args,
} from './statement-test-support';
import {
  type Body, type Linked, ADJUST, SECOND, abroad, activate, adjust, adjustArgs, change, changing, corrected, entryOf, everything,
  fetchedIds, link, linkItem, linked, pendingCorrection, purchase, removeStatement, retemplate, row,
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

const ACCEPT = 'accept_evidence';
const accept = (id: string): Promise<Body> => adjust(id, ACCEPT);
const rows = async (args: Args = {}): Promise<Body[]> => (await ok('list_transactions', args)).transactions as Body[];
const review = async (): Promise<string[]> => (await rows({ filter: { needs_review: true } })).map((one) => one.id as string);
const totals = async (): Promise<unknown> => (await ok('analyze_transactions')).total;
const changed = async (id: string): Promise<boolean> => (await row(id)).evidence_changed as boolean;

/** One alert; its id. */
async function one(amount = '120.00', more: Parameters<typeof alert>[1] = {}): Promise<string> {
  const before = await fetchedIds();
  alert(amount, more);
  return (await fetchedIds()).find((id) => !before.includes(id))!;
}

/** What a call changed in the ledger, without the history and the two evidences; the revisions are left out. */
const beside = (): unknown[] => sql((db) => (db.prepare(`
  SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ledger%'
    AND name NOT IN ('ledger_idempotency', 'ledger_adjustments', 'ledger_decided_evidence', 'ledger_message_evidence')
  ORDER BY name
`).pluck().all() as string[]).map((name) => (db.prepare(`SELECT * FROM ${name}`).all() as Body[])
  .map((found) => ({ ...found, revision: name === 'ledger_transactions' ? null : found.revision }))));

/** Accepts the evidence of one row and says that nothing else was touched and LINE was not asked. */
async function accepted(id: string): Promise<Body> {
  const { revision } = await row(id);
  const [before, asked] = [beside(), state.asked.length];
  const answer = await ok(ADJUST, adjustArgs(entryOf(id, ACCEPT, revision as number)));
  expect(beside()).toEqual(before);
  expect(state.asked).toHaveLength(asked);
  return (answer.adjusted as Body[])[0];
}

const addBank2 = async (): Promise<void> => {
  const made = await accounts({ action: 'add_account', provider: 'line', source_id: 'c-bank', name: 'Other' });
  await accounts({ action: 'add_card', provider: 'line', account_id: (made.account as Body).id, name: 'C', identifier: 'x3333' });
};

const conflict = async (id: string, operation = ACCEPT, revision?: number): Promise<Body> => {
  const before = everything();
  const at = revision ?? (await row(id)).revision as number;
  const error = await refused(ADJUST, adjustArgs(entryOf(id, operation, at)));
  expect(error.code).toBe('conflict');
  expect(everything()).toEqual(before);
  return error.details as Body;
};

/** A linked alert whose message then says `set`. */
async function linkedThen(set: string, amount = '120.00', more: Parameters<typeof alert>[1] = {}): Promise<Linked> {
  const made = await linked(line(amount), await one(amount, more));
  await row(made.id);
  change(made.id, set);
  return made;
}

describe('accepting changed evidence', () => {
  it('keeps a link whose message moved outside the days of the entry, and reports the next change', async () => {
    changing({ day: '2026-12-20' });
    const [id] = await fetchedIds();
    await linked(line('120.00'), id);
    await retemplate(SECOND);
    const before = await row(id);
    expect(before).toMatchObject({ evidence_changed: true, needs_review: true });
    const sums = await totals();

    expect(await accepted(id)).toEqual({ transaction_id: id, revision: before.revision + 1, hidden: false, evidence_changed: false });

    const after = await row(id);
    expect({ ...after, revision: before.revision, adjustment_history: before.adjustment_history })
      .toEqual({ ...before, evidence_changed: false, needs_review: after.needs_review });
    expect(await totals()).toEqual(sums);
    change(id, 'amount = 100');
    expect(await changed(id)).toBe(true);
  });

  it('keeps the card of a link whose message names another one, and reports a third one and none', async () => {
    const id = await one('120.00', { account: 'x9999' });
    await linked(line('120.00'), id);
    await row(id);
    change(id, "account_identifier = 'x2222'");
    expect(await changed(id)).toBe(true);

    await accepted(id);
    expect(await row(id)).toMatchObject({ evidence_changed: false, card: { id: state.cardA } });
    await addBank2();
    change(id, "account_identifier = 'x3333'");
    expect(await changed(id)).toBe(true);
    change(id, 'account_identifier = NULL');
    expect(await changed(id)).toBe(true);
  });

  it('keeps an assigned one, one left by a deletion, a hidden one and a marked one, all in one call', async () => {
    const assigned = await one('10.00', { account: 'x9999' });
    await adjust(assigned, 'assign', { card_id: state.cardA });
    const left = await one('20.00', { date: '2026-12-09' });
    const { statementId } = await linked(line('20.00'), left);
    await removeStatement(statementId);
    const hidden = await one('30.00');
    await adjust(hidden, 'hide');
    const marked = await one('40.00');
    const other = await one('41.00');
    await ok('classify_transactions', { duplicates: [{ transaction_id: marked, duplicate_of: other }] });
    const all = [assigned, left, hidden, marked];
    for (const id of all) await row(id);
    change(assigned, "account_identifier = 'x2222'");
    for (const id of [left, hidden, marked]) change(id, 'amount = 1');
    const before = await Promise.all(all.map(row));
    expect(before.map((found) => found.evidence_changed)).toEqual([true, true, true, true]);

    const entries = before.map((found) => entryOf(found.id, ACCEPT, found.revision));
    const answer = await ok(ADJUST, adjustArgs(...entries));

    expect((answer.adjusted as Body[]).map((found) => found.evidence_changed)).toEqual([false, false, false, false]);
    for (const [index, id] of all.entries()) {
      const after = await row(id);
      expect(after).toMatchObject({ evidence_changed: false, date: before[index].date, hidden: before[index].hidden });
      expect(after).toMatchObject({ duplicate_of: before[index].duplicate_of, overrides: before[index].overrides });
    }
  });

  it('keeps who, why and when in the history', async () => {
    const made = await linkedThen('amount = 100');
    change(made.id, "amount = 12000, date = '2026-12-20'");
    await accept(made.id);
    expect((await row(made.id)).adjustment_history.at(-1)).toEqual({
      operation: ACCEPT, actor: 'owner', reason: 'r', evidence: 'e', at: state.now, revision: (await row(made.id)).revision,
      old_values: { evidence_changed: true }, new_values: { evidence_changed: false },
    });
  });
});

describe('a change after an acceptance', () => {
  it('reports an assigned alert that loses its identifier', async () => {
    const id = await one('120.00', { account: 'x9999' });
    await adjust(id, 'assign', { card_id: state.cardA });
    await row(id);
    change(id, "account_identifier = 'x2222'");
    await accept(id);
    expect(await changed(id)).toBe(false);
    change(id, 'account_identifier = NULL');
    expect(await changed(id)).toBe(true);
  });

  it('asks nothing once the message names the card of the link again', async () => {
    const id = await one('120.00', { account: 'x9999' });
    await linked(line('120.00'), id);
    await row(id);
    change(id, "account_identifier = 'x2222'");
    await accept(id);
    change(id, "account_identifier = 'x1111'");
    expect(await changed(id)).toBe(false);
  });

  it('asks nothing once the message names its own card of the link again', async () => {
    const id = await one();
    await link(await saved([[null, [line('120.00')]]]), id);
    await row(id);
    change(id, "account_identifier = 'x2222'");
    await accept(id);
    change(id, "account_identifier = 'x1111'");
    expect(await changed(id)).toBe(false);
  });

  it('reports the first text again of a hidden alert', async () => {
    const id = await one();
    await adjust(id, 'hide');
    await row(id);
    change(id, 'amount = 1');
    await accept(id);
    change(id, 'amount = 12000');
    expect(await changed(id)).toBe(true);
  });
});

describe('a refused acceptance', () => {
  it.each<[string, string]>([
    ['amount_differs', 'amount = 100'], ['direction_differs', "direction = 'in'"],
  ])('names %s of a linked one, which an unlink ends', async (list, set) => {
    const made = await linkedThen(set);
    expect(await conflict(made.id)).toEqual({ [list]: [{ field: 'adjustments[0]', transaction_id: made.id, link_id: made.linkId }] });
    await ok(TOOL, {
      action: 'unlink', statement_id: made.statementId, link_id: made.linkId, expected_revision: 1, reason: 'r',
      comparison_token: (await ok(TOOL, { action: 'compare', statement_id: made.statementId })).comparison_token,
      idempotency_key: 'u',
    });
    expect(await changed(made.id)).toBe(false);
  });

  it('names wrong_account for a card that the message alone gives, of another account', async () => {
    await addBank2();
    const made = await linkedThen("account_identifier = 'x3333'");
    expect(await conflict(made.id)).toEqual({
      wrong_account: [{ field: 'adjustments[0]', transaction_id: made.id, link_id: made.linkId }],
    });
  });

  it('refuses in the order stale, correction_pending, no_change, and a link by its first reason', async () => {
    const id = await one();
    const clean = await conflict(id);
    expect(clean).toEqual({ no_change: [{ field: 'adjustments[0]', transaction_id: id }] });

    change(id, "state = 'checked'");
    pendingCorrection(id);
    expect(await conflict(id, ACCEPT, 9)).toEqual({ stale: [{ field: 'adjustments[0]', transaction_id: id, current_revision: 1 }] });
    expect(await conflict(id)).toEqual({ correction_pending: [{ field: 'adjustments[0]', transaction_id: id }] });

    const made = await linkedThen("direction = 'in', amount = 100", '130.00');
    expect(await conflict(made.id)).toEqual({
      direction_differs: [{ field: 'adjustments[0]', transaction_id: made.id, link_id: made.linkId }],
    });
  });

  it('accepts a linked, hidden one whose day moved', async () => {
    const made = await linkedThen("date = '2026-12-20'");
    await adjust(made.id, 'hide');
    expect(await changed(made.id)).toBe(true);
    await accept(made.id);
    expect(await changed(made.id)).toBe(false);
  });
});

describe('what an acceptance ends', () => {
  it('ends both of a row that is hidden and marked', async () => {
    const [id, other] = [await one('120.00'), await one('121.00')];
    await ok('classify_transactions', { duplicates: [{ transaction_id: id, duplicate_of: other }] });
    await adjust(id, 'hide');
    await row(id);
    change(id, 'amount = 1');
    await accept(id);
    expect(await changed(id)).toBe(false);
  });

  it('takes a checked hidden alert off the review after its correction', async () => {
    changing({ amount: '150.00' });
    const [id] = await fetchedIds();
    change(id, "state = 'checked'");
    await adjust(id, 'hide');
    await retemplate(SECOND);
    const { correction } = await row(id);
    await ok('classify_transactions', { corrections: [{ correction_id: correction.id, decision: 'accept' }] });
    expect(await review()).toContain(id);
    await accept(id);
    expect(await review()).not.toContain(id);
  });

  it('takes a linked alert that was hidden off the review', async () => {
    const made = await linkedThen("date = '2026-12-20'");
    await adjust(made.id, 'hide');
    expect(await review()).toContain(made.id);
    await accept(made.id);
    expect(await review()).not.toContain(made.id);
  });

  it('takes a marked row off the review', async () => {
    const [id, other] = [await one('120.00'), await one('121.00')];
    await ok('classify_transactions', { duplicates: [{ transaction_id: id, duplicate_of: other }] });
    await row(id);
    change(id, 'amount = 1');
    expect(await review()).toContain(id);
    await accept(id);
    expect(await review()).not.toContain(id);
  });

  it('makes the page that showed the changed evidence stale', async () => {
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    await ok('manage_merchants', { action: 'add_merchant', name: 'Cafe', patterns: ['Starbucks*'], categories: ['Food'] });
    const made = await linkedThen("date = '2026-12-20'");
    const page = await ok('list_transactions', { filter: { needs_review: true } });
    expect((page.transactions as Body[]).find((found) => found.id === made.id)).toMatchObject({ state: 'auto' });
    await accept(made.id);
    const error = await refused('classify_transactions', { acknowledge: [page.ack_token] });
    expect(error).toMatchObject({ code: 'conflict' });
  });
});

describe('an accepted message and a newer bill', () => {
  const needed = (found: Body): Body[] => (found.items as Body[]).filter((item) => item.link_id !== undefined && item.reasons.length > 0);

  it('keeps the link without a decision', async () => {
    const made = await linkedThen("date = '2026-12-20'");
    await accept(made.id);
    expect(needed(await corrected(made.statementId, line('120.00'), line('10.00', 'Kiosk')))).toEqual([]);
  });

  it('asks for a linked, hidden row whose day moved inside the days of the pair, until it is accepted', async () => {
    const made = await linked(line('120.00'), await one());
    await adjust(made.id, 'hide');
    await row(made.id);
    change(made.id, "date = '2026-12-11'");
    const found = await corrected(made.statementId, line('120.00'), line('10.00', 'Kiosk'));
    expect(linkItem(found).reasons).toContain('evidence_changed');
    await accept(made.id);
    expect(needed(await corrected(made.statementId, line('120.00'), line('10.00', 'Kiosk'), line('11.00', 'Bus')))).toEqual([]);
  });
});

describe('an acceptance beside other adjustments', () => {
  it('is stored with them, each with its own history, and none of them when it is refused', async () => {
    const [firstId, second, thirdId] = [await one('120.00'), await one('10.00'), await one('3485.00')];
    const statementId = await ofA(line('120.00'), line('3495.00', 'Starbucks', { original_amount: '100.00', original_currency: 'USD' }));
    const first = { id: firstId, linkId: await link(statementId, firstId) };
    const third = { id: thirdId, linkId: await link(statementId, thirdId, 1) };
    await row(first.id);
    change(first.id, "date = '2026-12-20'");
    const entries = async (acceptedRevision: number): Promise<Body[]> => [
      entryOf(first.id, ACCEPT, acceptedRevision), entryOf(second, 'hide', (await row(second)).revision),
      entryOf(third.id, 'set_settlement', (await row(third.id)).revision, { link_id: third.linkId, owner_confirmed: true, adopt_original: true }),
    ];
    const before = everything();
    await refused(ADJUST, adjustArgs(...await entries(99)));
    expect(everything()).toEqual(before);

    await ok(ADJUST, adjustArgs(...await entries((await row(first.id)).revision)));
    const last = async (id: string): Promise<string> => (await row(id)).adjustment_history.at(-1).operation as string;
    expect([await last(first.id), await last(second), await last(third.id)]).toEqual([ACCEPT, 'hide', 'set_settlement']);
  });
});

const unlink = async (statementId: string, linkId: string): Promise<unknown> => ok(TOOL, {
  action: 'unlink', statement_id: statementId, link_id: linkId, expected_revision: 1, reason: 'r',
  comparison_token: (await ok(TOOL, { action: 'compare', statement_id: statementId })).comparison_token, idempotency_key: 'u',
});

/** An alert that names no card of the ledger, assigned to card A. */
async function assignedTo(amount = '120.00', more: Parameters<typeof alert>[1] = {}): Promise<string> {
  const id = await one(amount, { account: 'x9999', ...more });
  await adjust(id, 'assign', { card_id: state.cardA });
  return id;
}

/** Reads another message of the row and accepts it. */
async function acceptNaming(id: string, set: string): Promise<void> {
  await row(id);
  change(id, set);
  expect(await changed(id)).toBe(true);
  await accept(id);
}

/** Puts a review in force that asks for no decision. */
const activateKept = (found: Body): Promise<unknown> => ok(TOOL, {
  action: 'activate', statement_id: found.statement_id, confirm_token: found.confirm_token, expected_revision: found.current_revision,
  reason: 'The bank sent a corrected bill.', idempotency_key: 'k',
});

describe('an accepted message in later decisions', () => {
  const posted = (): Body => line('120.00', 'Starbucks Silom', { transaction_date: undefined });
  const bill = (): Body[] => [line('120.00'), line('10.00', 'Kiosk')];

  it('stays through a move of its link', async () => {
    const id = await assignedTo();
    const made = await linked(line('120.00'), id);
    await acceptNaming(id, "account_identifier = 'x2222'");
    await activateKept(await corrected(made.statementId, ...bill()));
    expect((await row(id)).evidence_changed).toBe(false);
  });

  it('gives way to the present message at a move when the message changed again', async () => {
    const id = await assignedTo();
    const made = await linked(line('120.00'), id);
    await acceptNaming(id, "account_identifier = 'x2222'");
    await row(id);
    change(id, "account_identifier = 'x8888'");
    await activate(await corrected(made.statementId, ...bill()));
    expect((await row(id)).evidence_changed).toBe(false);
  });

  it('gives way to the present message at a new link', async () => {
    const id = await assignedTo();
    await acceptNaming(id, "account_identifier = 'x2222'");
    await row(id);
    change(id, "account_identifier = 'x8888'");
    await linked(line('120.00'), id);
    expect((await row(id)).evidence_changed).toBe(false);
  });

  it('gives way to the present message at an assignment', async () => {
    const made = await linkedThen('account_identifier = NULL');
    await accept(made.id);
    await removeStatement(made.statementId);
    await row(made.id);
    change(made.id, "account_identifier = 'x8888'");
    await adjust(made.id, 'assign', { card_id: state.cardA });
    expect(await row(made.id)).toMatchObject({ card: { id: state.cardA }, evidence_changed: false });
  });

  it('stays through the confirmation of a settlement', async () => {
    const made = await linked(abroad(), await purchase('100.00', { account: 'x9999' }));
    await acceptNaming(made.id, "account_identifier = 'x2222'");
    await adjust(made.id, 'set_settlement', { link_id: made.linkId, owner_confirmed: true });
    expect((await row(made.id)).evidence_changed).toBe(false);
  });

  it('outlives a deletion of the statement whose link laid nothing over the transaction', async () => {
    const id = await assignedTo();
    const made = await linked(posted(), id);
    await acceptNaming(id, "account_identifier = 'x2222'");
    await removeStatement(made.statementId);
    expect(await row(id)).toMatchObject({ card: { id: state.cardA }, evidence_changed: false });
  });

  it('accepted before a link outlives the link and a deletion', async () => {
    const id = await assignedTo();
    await acceptNaming(id, "account_identifier = 'x2222'");
    const made = await linked(posted(), id);
    await removeStatement(made.statementId);
    expect((await row(id)).evidence_changed).toBe(false);
  });

  it('is given back with the assignment and settlement from before an unlinked link', async () => {
    const id = await purchase('100.00', { account: 'x9999' });
    await adjust(id, 'assign', { card_id: state.cardA });
    const first = await linked(abroad(), id);
    await adjust(id, 'set_settlement', { link_id: first.linkId, owner_confirmed: true });
    await removeStatement(first.statementId);
    await acceptNaming(id, "account_identifier = 'x2222'");
    const before = await row(id);
    const second = await linked(abroad(), id);
    await unlink(second.statementId, second.linkId);
    const after = await row(id);
    expect(after).toMatchObject({ evidence_changed: false, date: before.date, card: before.card, settlement: before.settlement });
    change(id, "account_identifier = 'x8888'");
    expect((await row(id)).evidence_changed).toBe(true);
  });

  it('is not started by an assignment after a revert', async () => {
    const id = await assignedTo();
    await acceptNaming(id, "account_identifier = 'x2222'");
    await adjust(id, 'revert');
    await row(id);
    change(id, "account_identifier = 'x9999'");
    await adjust(id, 'assign', { card_id: state.cardA });
    await row(id);
    change(id, "account_identifier = 'x2222'");
    expect((await row(id)).evidence_changed).toBe(true);
  });

  it('keeps a hidden one reported when its settlement is taken back', async () => {
    const made = await linked();
    await adjust(made.id, 'set_settlement', { link_id: made.linkId, owner_confirmed: true });
    await removeStatement(made.statementId);
    await adjust(made.id, 'hide');
    await row(made.id);
    change(made.id, 'amount = 1');
    await adjust(made.id, 'unset_settlement');
    expect((await row(made.id)).evidence_changed).toBe(true);
  });
});

describe('keys and logs of an acceptance', () => {
  it('answers a repeated key again and refuses it with other arguments', async () => {
    const id = await one();
    await adjust(id, 'hide');
    await row(id);
    change(id, 'amount = 1');
    const entry = entryOf(id, ACCEPT, (await row(id)).revision as number);
    const call = adjustArgs(entry);
    const answer = await ok(ADJUST, call);
    expect(await ok(ADJUST, call)).toEqual(answer);
    expect((await row(id)).adjustment_history).toHaveLength(2);
    expect((await refused(ADJUST, { ...call, adjustments: [{ ...entry, reason: 'other' }] })).code).toBe('conflict');
  });

  it('writes no reason, evidence, amount or merchant to the log', async () => {
    const logged = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const id = await one('4321.00', { merchant: 'Secretshop' });
    await adjust(id, 'hide');
    await row(id);
    change(id, 'amount = 1');
    await adjust(id, ACCEPT, { reason: 'Hidden motive.', evidence: 'Private slip.' });
    expect(logged.mock.calls.map((call) => String(call[0])).join('')).not.toMatch(/motive|Private|4321|432100|Secretshop/);
  });
});
