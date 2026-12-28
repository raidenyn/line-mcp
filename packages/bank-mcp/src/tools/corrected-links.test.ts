/** Comparing, linking and settling a payment by its corrected values, through the tools. */
/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unnecessary-type-assertion -- tool answers, read as in the tests */
import { randomUUID } from 'crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type Args, TOOL, compare, line, ofA, ok, refused, saved, sql, start, startRegex, state, stop, stopRegex,
} from './statement-test-support';
import {
  ADJUST, type Body, type Linked, abroad, activate, adjust, adjustArgs, change, correct, corrected, entriesOf, entryOf,
  everything, lastEntry, link, linked, lists, original, pendingCorrection, purchase, removeStatement, row,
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
/** A payment of baht. */
const baht = (amount = '120.00', more: Parameters<typeof purchase>[1] = {}): Promise<string> => purchase(amount, { ...THB, ...more });

const items = async (statementId: string): Promise<Body[]> => (await compare(statementId) as Body).items as Body[];
const first = async (statementId: string): Promise<Body> => (await items(statementId))[0];
const transactionIds = (item: Body): string[] => (item.transactions as Body[]).map((one) => one.id as string);
const automatic = async (statementId: string): Promise<Body> => (await first(statementId)).automatic_action as Body;

/** A correction of the message's amount that waits for the owner. */
const proposed = (id: string, minor: number): void => {
  pendingCorrection(id);
  sql((db) => db.prepare('UPDATE ledger_corrections SET amount = ? WHERE transaction_id = ?').run(minor, id));
};

const unlink = async (made: Linked): Promise<unknown> => ok(TOOL, {
  action: 'unlink', statement_id: made.statementId, comparison_token: (await entriesOf(made.statementId)).token,
  link_id: made.linkId, expected_revision: 1, reason: 'Not this one.', idempotency_key: randomUUID(),
});

const settling = async ({ id, linkId }: Linked, more: Args = {}): Promise<Args> =>
  adjustArgs(entryOf(id, 'set_settlement', (await row(id)).revision as number, { link_id: linkId, ...more }));
const settle = async (made: Linked, more: Args = {}): Promise<unknown> => ok(ADJUST, await settling(made, more));

/** A baht payment corrected to `amount`, then linked to the entry of `billed`. */
async function correctedAndLinked(amount = '125.00', billed = amount): Promise<Linked> {
  const id = await baht();
  await correct(id, { amount });
  return linked(line(billed), id);
}

describe('comparing a corrected transaction', () => {
  it('matches the entry of the corrected amount, and leaves no difference once linked', async () => {
    const id = await baht();
    const statementId = await ofA(line('125.00'));
    expect((await first(statementId)).result).toBe('amount_difference');

    await correct(id, { amount: '125.00' });
    expect(await first(statementId)).toMatchObject({ result: 'matched', automatic_action: { action: 'link', allowed: true } });
    await link(statementId, id);

    const answer = await compare(statementId) as Body;
    expect((answer.items as Body[])[0]).toMatchObject({ result: 'prior_decision', reasons: ['linked'] });
    expect(answer.arithmetic.linked).toMatchObject(answer.arithmetic.extracted as Body);
  });

  it('lays the day of a link over the corrected one, and an unlink gives the corrected values back', async () => {
    const id = await baht();
    await correct(id, { amount: '125.00', date: '2026-12-09' });
    const made = await linked(line('125.00', 'Starbucks', { transaction_date: '2026-12-08', posting_date: '2026-12-09' }), id);
    expect(await row(id)).toMatchObject({ amount: '125.00', date: '2026-12-08' });
    await unlink(made);
    expect(await row(id)).toMatchObject({ amount: '125.00', date: '2026-12-09', evidence_changed: false });
  });

  it('settles a foreign purchase, and shows the value of the correction once that is taken back', async () => {
    const id = await purchase('90.00');
    await correct(id, { amount: '10.00' });
    const made = await linked(line('340.00', 'Starbucks', original('10.00')), id);
    await settle(made);
    expect(await row(id)).toMatchObject({ amount: '10.00', base_amount: '340.00' });
    await adjust(id, 'unset_settlement');
    expect(await row(id)).toMatchObject({ amount: '10.00', base_amount: '348.50', rate: '34.85', settlement: null });
  });

  it('refuses a link with the token of the comparison before the correction', async () => {
    const id = await baht();
    const statementId = await ofA(line('125.00'));
    const { token, items: found } = await entriesOf(statementId);
    await correct(id, { amount: '125.00' });
    const error = await refused(TOOL, {
      action: 'link', statement_id: statementId, comparison_token: token, idempotency_key: randomUUID(),
      links: [{ entry_id: found[0].entry.entry_id as string, transaction_id: id, owner_confirmed: true, reason: 'mine' }],
    });
    expect(error).toMatchObject({ code: 'conflict', details: { reason: 'stale_comparison' } });
  });

  it('does not take the amount that the pending correction of the message proposes', async () => {
    const id = await baht();
    await correct(id, { amount: '125.00' });
    proposed(id, 20000);
    const statementId = await ofA(line('125.00'), line('200.00', 'Starbucks', { transaction_date: '2026-12-13', posting_date: '2026-12-14' }));
    const [of125, of200] = await items(statementId);
    expect(transactionIds(of125)).toEqual([id]);
    expect(transactionIds(of200)).toEqual([]);
  });

  it('leaves the correction when the statement is deleted', async () => {
    const made = await correctedAndLinked();
    await removeStatement(made.statementId);
    expect(await row(made.id)).toMatchObject({ amount: '125.00', corrected: { original: { amount: '120.00' } } });
  });
});

describe('the boundary of a corrected day', () => {
  it('blocks the settlement of an alert that is corrected to the last day', async () => {
    const id = await purchase();
    await correct(id, { date: '2026-12-25' });
    const statementId = await saved([[state.cardA, [
      line('3495.00', 'Starbucks', { transaction_date: '2026-12-24', posting_date: '2026-12-25', ...original('100.00') }),
    ]]], { statement_date: '2026-12-25', period_to: '2026-12-25' });
    await link(statementId, id);
    expect(await automatic(statementId)).toMatchObject({ action: 'settle', allowed: false, blocked_by: ['near_cutoff'] });
  });
});

describe('adopting the original over a correction', () => {
  const ADOPT = { adopt_original: true, owner_confirmed: true };

  it('refuses a corrected amount and offers no adoption', async () => {
    const id = await baht('3485.00');
    await correct(id, { amount: '3480.00' });
    const made = await linked(abroad(), id);
    expect((await automatic(made.statementId)).blocked_by).not.toContain('original_unconfirmed');
    const before = everything();
    const error = await refused(ADJUST, await settling(made, ADOPT));
    expect(lists(error)).toEqual(['not_adoptable']);
    expect(error.details.not_adoptable[0].because).toBe('corrected_amount');
    expect(everything()).toEqual(before);
  });

  it('adopts over a correction of the day alone', async () => {
    const id = await baht('3485.00');
    await correct(id, { date: '2026-12-09' });
    const made = await linked(abroad(), id);
    expect((await automatic(made.statementId)).blocked_by).toContain('original_unconfirmed');
    await settle(made, ADOPT);
    expect(await row(id)).toMatchObject({ amount: '100.00', currency: 'USD' });
  });
});

/** A corrected and linked payment whose message then says another amount. */
async function changedAfterTheLink(): Promise<Linked> {
  const made = await correctedAndLinked();
  change(made.id, 'amount = 20000');
  expect((await row(made.id)).evidence_changed).toBe(true);
  return made;
}

const agreed = async (id: string): Promise<void> => {
  expect(await row(id)).toMatchObject({ amount: '125.00', evidence_changed: false });
};

describe('changed evidence of a corrected transaction', () => {
  it('blocks the automatic link, and a confirmed one takes the present message', async () => {
    const id = await baht();
    await correct(id, { amount: '125.00' });
    change(id, 'amount = 20000');
    const statementId = await ofA(line('125.00'));
    expect(await automatic(statementId)).toMatchObject({ action: 'link', allowed: false, blocked_by: ['evidence_changed'] });
    await link(statementId, id);
    await agreed(id);
  });

  it('takes the present message with a move that the owner decided', async () => {
    const made = await changedAfterTheLink();
    const found = await corrected(made.statementId, line('125.00', 'Starbucks', { transaction_date: '2026-12-11', posting_date: '2026-12-12' }));
    await activate(found);
    await agreed(made.id);
  });

  it('takes the present message with a confirmed settlement, and not with an automatic one', async () => {
    const id = await purchase('90.00');
    await correct(id, { amount: '100.00' });
    const made = await linked(abroad(), id);
    change(id, 'amount = 9500');
    const error = await refused(ADJUST, await settling(made));
    expect(error.details.needs_owner[0].blocked_by).toEqual(['evidence_changed']);
    await settle(made, { owner_confirmed: true });
    expect(await row(id)).toMatchObject({ amount: '100.00', evidence_changed: false });
  });
});

describe('history of a corrected transaction without a settlement', () => {
  const MONEY = ['base_amount', 'rate', 'settled_entry', 'amount', 'currency'];
  const plain = async (id: string, operation: string): Promise<void> => {
    const entry = await lastEntry(id);
    expect(entry.operation).toBe(operation);
    for (const field of MONEY) expect([field in entry.old_values, field in entry.new_values]).toEqual([false, false]);
  };

  it('has no money values for an assignment, a link and an unlink', async () => {
    const id = await baht('120.00', { account: 'x9999' });
    await correct(id, { amount: '125.00' });
    const assigned = await adjust(id, 'assign', { card_id: state.cardA });
    expect(assigned).not.toHaveProperty('base_amount');
    await plain(id, 'assign');
    const made = await linked(line('125.00'), id);
    await plain(id, 'link');
    await unlink(made);
    await plain(id, 'unlink');
  });
});

describe('a settlement that a deleted statement left', () => {
  it('refuses a correction until it is taken back', async () => {
    const id = await purchase('90.00');
    await correct(id, { amount: '100.00' });
    const made = await linked(abroad(), id);
    await settle(made);
    await removeStatement(made.statementId);
    const error = await refused(ADJUST, adjustArgs(entryOf(id, 'correct', (await row(id)).revision as number, {
      correction: { amount: '101.00' },
    })));
    expect(lists(error)).toEqual(['settled']);
    await adjust(id, 'unset_settlement');
    await correct(id, { amount: '101.00' });
    expect(await row(id)).toMatchObject({ amount: '101.00' });
  });
});
