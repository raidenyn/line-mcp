import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';

import {
  type Args, TOOL, alert, fetched, line, ofA, ok, refused, saved, sql, start, startRegex, state, stop, stopRegex,
} from './statement-test-support';
import {
  ADJUST, abroad, adjustArgs, change, entriesOf, entryOf, everything, link, linked, lists, original, pendingCorrection, purchase,
  removeStatement, row, type Body, type Linked, activate, corrected, lastEntry, linkItem,
} from './settlement-test-support';

beforeAll(startRegex);
afterAll(stopRegex);

beforeEach(async () => {
  await start(vi.fn<() => Promise<number | null>>().mockResolvedValue(34.85));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stop();
});

const THB = { currency: 'THB' };
const DECEMBER = { date_from: '2026-12-01', date_to: '2026-12-31' };
const ADOPT = { adopt_original: true, owner_confirmed: true };
const SHOWN = {
  amount: '100.00', currency: 'USD', base_amount: '3495.00',
  settlement: { billed_amount: '3495.00', original: { amount: '3485.00', currency: 'THB' } },
};

/** A payment of 3,485.00 THB, or of another amount of baht. */
const baht = (amount = '3485.00', more: Parameters<typeof alert>[1] = {}): Promise<string> => purchase(amount, { ...THB, ...more });

/** A baht payment linked to the entry of 100.00 USD billed at 3,495.00. */
const bahtLinked = async (entry: Body = abroad()): Promise<Linked> => linked(entry, await baht());

const revision = async (id: string): Promise<number> => (await row(id)).revision as number;

async function adopting({ id, linkId }: Linked, more: Args = ADOPT): Promise<Args> {
  return adjustArgs(entryOf(id, 'set_settlement', await revision(id), { link_id: linkId, ...more }));
}
const adopt = async (made: Linked): Promise<Body> => ((await ok(ADJUST, await adopting(made))).adjusted as Body[])[0];
const undo = async (id: string): Promise<Body> =>
  ((await ok(ADJUST, adjustArgs(entryOf(id, 'unset_settlement', await revision(id))))).adjusted as Body[])[0];

/** A refused call, which must leave the whole ledger as it was; its lists. */
async function refusedAs(args: Args, list: string): Promise<Body> {
  const before = everything();
  const error = await refused(ADJUST, args);
  expect(error.code).toBe('conflict');
  expect(lists(error)).toEqual([list]);
  expect(everything()).toEqual(before);
  return (error.details as Body)[list][0] as Body;
}

const month = async (): Promise<string[]> => [
  (await ok('list_transactions', { filter: DECEMBER, include_summary: true }) as Body).summary.total.outcome as string,
  (await ok('analyze_transactions', { filter: DECEMBER }) as Body).total.outcome as string,
];

/** A baht payment paired with a credit of the same money. */
async function paired(made: Linked): Promise<string> {
  alert('-3485.00', { date: '2026-12-20' });
  const credit = (await fetched()).find((one) => one.date === '2026-12-20')!.id as string;
  change(credit, "direction = 'in'");
  await ok(ADJUST, adjustArgs(entryOf(made.id, 'pair_refund', await revision(made.id), {
    refund_id: credit, refund_revision: await revision(credit),
  })));
  return credit;
}

describe('adopting a printed original amount', () => {
  it('shows the original and the billed amount, keeps what the owner gave the payment and changes the totals', async () => {
    const id = await baht();
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    await ok('manage_categories', { action: 'add_tag', name: 'Trip' });
    change(id, "state = 'checked'");
    await ok('classify_transactions', {
      answers: [{ transaction_id: id, category: 'Food' }], tags: [{ add: ['Trip'], transaction_ids: [id] }],
      comments: [{ transaction_id: id, text: 'lunch' }],
    });
    const made = await linked(abroad(), id);
    const before = await row(id);
    expect(await month()).toEqual(['3485.00', '3485.00']);
    const answer = await adopt(made);
    expect(answer).toMatchObject(SHOWN);
    const after = await row(id);
    expect(after).toMatchObject(SHOWN);
    for (const key of ['state', 'category', 'tags', 'comment', 'date', 'occurred_at']) expect(after[key]).toEqual(before[key]);
    expect(await month()).toEqual(['3495.00', '3495.00']);
    expect(after.adjustment_history.at(-1)).toMatchObject({
      operation: 'set_settlement', actor: 'owner',
      old_values: { amount: '3485.00', currency: 'THB' }, new_values: { amount: '100.00', currency: 'USD' },
    });
  });

  it('works alike for a payment that the owner entered by hand', async () => {
    const added = await ok('add_transactions', {
      transactions: [{
        account_id: state.bank, card_id: state.cardA, date: '2026-12-10', description: 'Starbucks', direction: 'out',
        amount: '3485.00', currency: 'THB',
      }],
      idempotency_key: randomUUID(),
    }) as Body;
    const made = await linked(abroad(), added.transactions[0].id as string);
    await adopt(made);
    expect(await row(made.id)).toMatchObject({ ...SHOWN, origin: 'manual' });
    for (const operation of ['hide', 'restore']) await ok(ADJUST, adjustArgs(entryOf(made.id, operation, await revision(made.id))));
    expect(await row(made.id)).toMatchObject({ ...SHOWN, hidden: false });
  });

  it('keeps the value when the message says the billed amount already', async () => {
    const made = await linked(abroad(), await baht('3495.00'));
    await adopt(made);
    expect(await row(made.id)).toMatchObject({
      amount: '100.00', currency: 'USD', base_amount: '3495.00', settlement: { original: { amount: '3495.00', currency: 'THB' } },
    });
    expect(await month()).toEqual(['3495.00', '3495.00']);
  });

  it('adopts the original of a refund', async () => {
    const id = await baht();
    change(id, "direction = 'in'");
    const made = await linked(line('3495.00', 'Starbucks', { direction: 'credit', ...original('100.00') }), id);
    await adopt(made);
    expect(await row(id)).toMatchObject({ ...SHOWN, direction: 'in' });
    expect((await ok('analyze_transactions', {}) as Body).total).toMatchObject({ income: '3495.00', outcome: '0.00' });
  });
});

describe('needs the owner and the argument', () => {
  it('refuses the adoption without the yes, before any message is fetched', async () => {
    const made = await bahtLinked();
    const args = await adopting(made, { adopt_original: true });
    state.asked = [];
    const before = everything();
    expect(await refused(ADJUST, args)).toMatchObject({ code: 'invalid_argument', details: { field: 'adjustments[0].owner_confirmed' } });
    expect([state.asked, everything()]).toEqual([[], before]);
  });

  it('settles nothing of another currency without the argument', async () => {
    const made = await bahtLinked();
    const found = await refusedAs(await adopting(made, { owner_confirmed: true }), 'not_settleable');
    expect(found.because).toBe('currency_differs');
  });
});

describe('refuses an adoption', () => {
  const thb = (): Body => original('3485.00', 'THB');

  it.each<[string, () => Promise<Linked>]>([
    ['payment_foreign', async () => linked(abroad(), await purchase('100.00', { currency: 'EUR' }))],
    ['original_not_foreign', async () => linked(line('3495.00', 'Starbucks'), await baht('3495.00'))],
    ['original_not_foreign', async () => bahtLinked(line('3495.00', 'Starbucks', thb()))],
  ])('with %s', async (because, make) => {
    const made = await make();
    expect((await refusedAs(await adopting(made), 'not_adoptable')).because).toBe(because);
  });

  it('with added_from_statement', async () => {
    const statementId = await ofA(abroad());
    const { token, items } = await entriesOf(statementId);
    const added = await ok('add_transactions', {
      statement_id: statementId, comparison_token: token, entries: [{ entry_id: items[0].entry.entry_id as string }],
      idempotency_key: randomUUID(),
    }) as Body;
    const id = added.transactions[0].id as string;
    const made = { id, statementId, linkId: (await row(id)).statement_links[0].link_id as string };
    expect((await refusedAs(await adopting(made), 'not_adoptable')).because).toBe('added_from_statement');
  });

  it('of a side of a refund pair, until the pair is taken off', async () => {
    const made = await bahtLinked();
    const credit = await paired(made);
    expect((await refusedAs(await adopting(made), 'paired')).refund_pair).toBe(credit);
    await ok(ADJUST, adjustArgs(entryOf(made.id, 'unpair_refund', await revision(made.id))));
    await adopt(made);
    expect(await row(made.id)).toMatchObject(SHOWN);
  });

  it('that is made already', async () => {
    const made = await bahtLinked();
    await adopt(made);
    expect((await refusedAs(await adopting(made), 'no_change')).billed_amount).toBe('3495.00');
  });

  it.each<[string, (made: Linked) => unknown]>([
    ['correction_pending', ({ id }) => pendingCorrection(id)],
    ['overlap', () => saved([[state.cardA, [line('70.00', 'Grocer', { transaction_date: '2026-12-06', posting_date: '2026-12-06' })]]], {
      statement_date: '2026-12-06', period_from: '2026-11-06', period_to: '2026-12-06',
    })],
    ['draft', ({ statementId }) => sql((db) => db.prepare("UPDATE ledger_statements SET state = 'draft' WHERE id = ?").run(statementId))],
  ])('for everyone with %s', async (code, block) => {
    const made = await bahtLinked();
    await block(made);
    expect((await refusedAs(await adopting(made), 'blocked')).blocked_by).toEqual([code]);
  });

  it.each<[string, string, (made: Linked) => unknown, Args, number]>([
    ['another revision before another link', 'stale', () => {}, { link_id: 'nobody' }, 7],
    ['another link before hidden', 'not_linked', ({ id }) => change(id, 'hidden = 1'), { link_id: 'nobody' }, 0],
    ['hidden before marked', 'hidden', ({ id }) => change(id, 'hidden = 1, duplicate_of = id'), {}, 0],
    ['marked before made already', 'marked_duplicate', async (made) => { await adopt(made); change(made.id, 'duplicate_of = id'); }, {}, 0],
    ['made already before what cannot adopt', 'no_change', async (made) => { await adopt(made); change(made.id, "origin = 'statement'"); }, {}, 0],
    ['what cannot adopt before a pair', 'not_adoptable', async (made) => { await paired(made); change(made.id, "origin = 'statement'"); }, {}, 0],
    ['a pair before a correction', 'paired', async (made) => { await paired(made); pendingCorrection(made.id); }, {}, 0],
  ])('in order: %s', async (_, list, prepare, more, expected) => {
    const made = await bahtLinked();
    await prepare(made);
    const args = adjustArgs(entryOf(made.id, 'set_settlement', expected || await revision(made.id), {
      link_id: made.linkId, ...ADOPT, ...more,
    }));
    await refusedAs(args, list);
  });

  it.each<[string, (made: Linked) => void]>([
    ['the chat cannot be read', () => { state.lineDown = true; }],
    ['the alert may be of another bill', ({ id }) => change(id, "date = '2026-11-01'")],
  ])('not when only %s', async (_, gap) => {
    const made = await bahtLinked();
    gap(made);
    await adopt(made);
    expect(await row(made.id)).toMatchObject(SHOWN);
  });
});

describe('taking an adoption back', () => {
  it('gives the own facts, every total and a history of both states', async () => {
    const made = await bahtLinked();
    await adopt(made);
    expect(await undo(made.id)).toMatchObject({ amount: '3485.00', currency: 'THB', base_amount: '3485.00', settlement: null });
    const after = await row(made.id);
    expect(after).toMatchObject({ amount: '3485.00', currency: 'THB', base_amount: '3485.00', settlement: null });
    expect(await month()).toEqual(['3485.00', '3485.00']);
    expect(after.adjustment_history.at(-1)).toMatchObject({
      operation: 'unset_settlement', old_values: { amount: '100.00', currency: 'USD' }, new_values: { amount: '3485.00', currency: 'THB' },
    });
  });

  it('takes an adoption off a hidden and a marked row', async () => {
    const made = await bahtLinked();
    await adopt(made);
    change(made.id, 'hidden = 1, duplicate_of = id');
    expect(await undo(made.id)).toMatchObject({ amount: '3485.00', currency: 'THB', hidden: true });
  });

  it('adopts after a settlement was taken back', async () => {
    const made = await bahtLinked();
    await adopt(made);
    await undo(made.id);
    expect((await entriesOf(made.statementId)).items[0].automatic_action).toMatchObject({
      blocked_by: ['original_unconfirmed', 'settlement_reversed'],
    });
    await adopt(made);
    expect(await row(made.id)).toMatchObject(SHOWN);
  });

  it('keeps the original of an adopted row through a settlement of another billed amount', async () => {
    const made = await bahtLinked();
    await adopt(made);
    await removeStatement(made.statementId);
    const statementId = await ofA(line('3500.00', 'Starbucks', original('100.00')));
    const again = { id: made.id, statementId, linkId: await link(statementId, made.id) };
    const answer = (await ok(ADJUST, await adopting(again, {}))).adjusted as Body[];
    expect(answer[0]).toMatchObject({ amount: '100.00', currency: 'USD', base_amount: '3500.00' });
    expect(await row(made.id)).toMatchObject({
      amount: '100.00', base_amount: '3500.00', settlement: { original: { amount: '3485.00', currency: 'THB' } },
    });
  });
});

describe('one call', () => {
  it('adopts one and settles another in one call', async () => {
    const ids = [await baht(), await purchase('10.00', { merchant: 'Kiosk' })];
    const statementId = await ofA(abroad(), line('351.00', 'Kiosk', original('10.00')));
    const links = [await link(statementId, ids[0], 0), await link(statementId, ids[1], 1)];
    const adjusted = (await ok(ADJUST, adjustArgs(
      entryOf(ids[0], 'set_settlement', await revision(ids[0]), { link_id: links[0], ...ADOPT }),
      entryOf(ids[1], 'set_settlement', await revision(ids[1]), { link_id: links[1] }),
    ))).adjusted as Body[];
    expect(adjusted[0]).toMatchObject(SHOWN);
    expect(adjusted[1]).toMatchObject({ base_amount: '351.00', settlement: { original: null } });
    expect(adjusted[1]).not.toHaveProperty('amount');
    const actors = await Promise.all(ids.map(async (id) => ((await row(id)).adjustment_history as Body[]).at(-1)!.actor as string));
    expect(actors).toEqual(['owner', 'agent']);
  });

  it('answers a repeat from the store without asking the source, and not a changed one', async () => {
    const made = await bahtLinked();
    const args = await adopting(made);
    const first = await ok(ADJUST, args);
    state.asked = [];
    expect(await ok(ADJUST, args)).toEqual(first);
    expect(state.asked).toEqual([]);
    const [adjustment] = args.adjustments as Body[];
    const without = { ...adjustment, adopt_original: undefined };
    expect(await refused(ADJUST, { ...args, adjustments: [without] })).toMatchObject({
      code: 'conflict', details: { reason: 'idempotency_key_reused' },
    });
  });
});

describe('arguments', () => {
  it.each<[string, Body, string]>([
    ['a text', { operation: 'set_settlement', link_id: 'l', owner_confirmed: true, adopt_original: 'yes' }, 'adopt_original'],
    ['true without the yes', { operation: 'set_settlement', link_id: 'l', adopt_original: true }, 'owner_confirmed'],
    ['true with a no', { operation: 'set_settlement', link_id: 'l', adopt_original: true, owner_confirmed: false }, 'owner_confirmed'],
    ['true with hide', { operation: 'hide', adopt_original: true }, 'adopt_original'],
    ['false with hide', { operation: 'hide', adopt_original: false }, 'adopt_original'],
    ['true with unset_settlement', { operation: 'unset_settlement', adopt_original: true }, 'adopt_original'],
    ['false with unset_settlement', { operation: 'unset_settlement', adopt_original: false }, 'adopt_original'],
  ])('refuses %s', async (_, given, field) => {
    state.asked = [];
    const args = adjustArgs({ transaction_id: 't', expected_revision: 1, reason: 'r', evidence: 'e', ...given });
    expect(await refused(ADJUST, args)).toMatchObject({ code: 'invalid_argument', details: { field: `adjustments[0].${field}` } });
    expect(state.asked).toEqual([]);
  });

  it('takes false with set_settlement as absent', async () => {
    const made = await linked();
    const answer = await ok(ADJUST, await adopting(made, { adopt_original: false }));
    expect((answer.adjusted as Body[])[0].settlement.original).toBeNull();
  });
});

const unlinkRow = async (made: Linked): Promise<void> => {
  const { token } = await entriesOf(made.statementId);
  const [found] = (await row(made.id)).statement_links as Body[];
  await ok(TOOL, {
    action: 'unlink', statement_id: made.statementId, comparison_token: token, link_id: found.link_id as string,
    expected_revision: found.revision, reason: 'wrong', idempotency_key: randomUUID(),
  });
};
const adoptedPurchase = async (): Promise<Linked> => {
  const made = await bahtLinked();
  await adopt(made);
  return made;
};
const revertRow = async (id: string): Promise<Body> =>
  ((await ok(ADJUST, adjustArgs(entryOf(id, 'revert', await revision(id))))).adjusted as Body[])[0];
const USD = { amount: '100.00', currency: 'USD' };
const OWN = { amount: '3485.00', currency: 'THB' };
const billed = (amount: string, more: Body = original('100.00')): Body => line(amount, 'Starbucks', more);

describe('the ways back and the deletion', () => {
  it('unlinks with all of it, naming both states', async () => {
    const made = await adoptedPurchase();
    await unlinkRow(made);
    expect(await row(made.id)).toMatchObject({ ...OWN, base_amount: '3485.00', settlement: null });
    expect(await month()).toEqual(['3485.00', '3485.00']);
    expect(await lastEntry(made.id)).toMatchObject({ operation: 'unlink', old_values: USD, new_values: OWN });
  });

  it('keeps the adoption when the statement is deleted, and reverts all of it after', async () => {
    const made = await adoptedPurchase();
    const before = await row(made.id);
    await removeStatement(made.statementId);
    const kept = await row(made.id);
    expect(kept).toMatchObject({ ...SHOWN, statement_links: [] });
    expect(await month()).toEqual(['3495.00', '3495.00']);
    for (const key of ['date', 'occurred_at', 'category', 'state']) expect(kept[key]).toEqual(before[key]);
    expect(await lastEntry(made.id)).toMatchObject({ operation: 'statement_deleted', old_values: USD, new_values: USD });
    expect(await revertRow(made.id)).toMatchObject({ ...OWN, base_amount: '3485.00', settlement: null });
    expect(await lastEntry(made.id)).toMatchObject({ operation: 'revert', old_values: USD, new_values: OWN });
  });

  it('gives an earlier adoption back when a later link is taken back', async () => {
    const made = await adoptedPurchase();
    await removeStatement(made.statementId);
    const statementId = await ofA(abroad());
    await unlinkRow({ id: made.id, statementId, linkId: await link(statementId, made.id) });
    expect(await row(made.id)).toMatchObject(SHOWN);
  });
});

describe('an adoption after a replacement', () => {
  it('moves to the corrected billed amount and takes it back to what the message says', async () => {
    const made = await adoptedPurchase();
    const answer = await activate(await corrected(made.statementId, billed('3500.00')));
    expect(answer.moved[0]).toMatchObject({
      ...USD, base_amount: '3500.00', settlement: { billed_amount: '3500.00', original: OWN },
    });
    expect(await lastEntry(made.id)).toMatchObject({ operation: 'relink', old_values: USD, new_values: USD });
    await unlinkRow(made);
    expect(await row(made.id)).toMatchObject(OWN);
  });

  it.each<[string, Body]>([
    ['101.00 USD', billed('3500.00', original('101.00'))],
    ['100.00 EUR', billed('3500.00', original('100.00', 'EUR'))],
    ['3,495.00 THB without an original', billed('3495.00', {})],
  ])('refuses a move to an entry of %s', async (_, entry) => {
    const made = await adoptedPurchase();
    const found = await corrected(made.statementId, entry);
    const error = await refused(TOOL, {
      action: 'activate', statement_id: found.statement_id, confirm_token: found.confirm_token,
      expected_revision: found.current_revision, reason: 'r', idempotency_key: randomUUID(),
      decisions: [{ link_id: linkItem(found).link_id, entry_id: linkItem(found).candidates[0]?.entry_id ?? found.items[0].entry_id }],
    });
    expect((error.details as Body).refused[0].reason).toBe('amount_differs');
    expect(await row(made.id)).toMatchObject(SHOWN);
  });

  it('is kept by a kept link', async () => {
    const made = await adoptedPurchase();
    const before = await row(made.id);
    const found = await corrected(made.statementId, abroad(), line('10.00', 'Kiosk'));
    await ok(TOOL, {
      action: 'activate', statement_id: found.statement_id, confirm_token: found.confirm_token,
      expected_revision: found.current_revision, reason: 'r', idempotency_key: randomUUID(),
    });
    const after = await row(made.id);
    expect([after.amount, after.adjustment_history]).toEqual(['100.00', before.adjustment_history]);
  });

  it('is taken off whole by a dropped link', async () => {
    const made = await adoptedPurchase();
    const answer = await activate(await corrected(made.statementId, billed('3500.00')), true);
    expect(answer.dropped[0]).toMatchObject({ ...OWN, base_amount: '3485.00', settlement: null });
  });
});

describe('a settlement without an adoption', () => {
  it('has no amount in any history entry or answer', async () => {
    const made = await linked();
    await ok(ADJUST, await adopting(made, { owner_confirmed: true }));
    const answer = await activate(await corrected(made.statementId, billed('3500.00')));
    expect(answer.moved[0]).not.toHaveProperty('amount');
    await unlinkRow(made);
    for (const { old_values: was, new_values: is } of (await row(made.id)).adjustment_history as Body[]) {
      expect([was, is].filter((values) => 'amount' in (values as Body))).toEqual([]);
    }
  });
});
