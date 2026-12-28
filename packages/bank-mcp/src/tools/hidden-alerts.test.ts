/** Hiding and restoring the alerts of bank messages, through the tools. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';

import {
  type Args, BANK, TEMPLATE, TOOL, accounts, alert, line, ofA, ok, refused, sql, start, startRegex, state, stop, stopRegex,
} from './statement-test-support';
import {
  type Body, ADJUST, SECOND, adjust, adjustArgs, change, changing, entriesOf, entryOf, fetchedIds, linked, retemplate, row,
} from './settlement-test-support';

let rates: () => Promise<number | null>;

beforeAll(startRegex);
afterAll(stopRegex);

beforeEach(async () => {
  rates = () => Promise.resolve(null);
  await start(() => rates());
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stop();
});

const rows = async (args: Args = {}): Promise<Body[]> => (await ok('list_transactions', args)).transactions as Body[];
const ids = async (args: Args = {}): Promise<string[]> => (await rows(args)).map((one) => one.id as string);
const listed = (filter: Args): Promise<string[]> => ids({ filter });
const review = (): Promise<string[]> => listed({ needs_review: true });
const summary = async (): Promise<unknown> => (await ok('list_transactions', { include_summary: true })).summary;
const total = async (): Promise<unknown> => (await ok('analyze_transactions')).total;
const counts = async (): Promise<Body> => ((await ok('ledger_status')).sources as Body[])[0].transactions;
const figures = async (): Promise<unknown[]> => [await summary(), await total(), await counts()];

/** One alert of 120.00 THB; its id. */
async function one(amount = '120.00', more: Parameters<typeof alert>[1] = {}): Promise<string> {
  const before = await fetchedIds();
  alert(amount, more);
  return (await fetchedIds()).find((id) => !before.includes(id))!;
}

async function classified(id: string): Promise<void> {
  await ok('manage_categories', { action: 'add_category', name: 'Food' });
  await ok('manage_categories', { action: 'add_tag', name: 'Trip' });
  await ok('classify_transactions', {
    answers: [{ transaction_id: id, category: 'Food' }], tags: [{ add: ['Trip'], transaction_ids: [id] }],
    comments: [{ transaction_id: id, text: 'lunch' }],
  });
}

/** A row of `changing`, read by the second half of its text from now on. */
async function hiddenThenReadAs(later: Parameters<typeof changing>[0]): Promise<string> {
  changing(later);
  const [id] = await fetchedIds();
  await adjust(id, 'hide');
  await retemplate(SECOND);
  return id;
}



describe('hiding the alert of a bank message', () => {
  it('takes it out of everything, and restore gives back its row and every total', async () => {
    const id = await one();
    await classified(id);
    const before = await row(id);
    const totals = await figures();

    await adjust(id, 'hide');
    expect([await ids(), await review(), await listed({ state: 'open' })].flat()).not.toContain(id);
    expect(await counts()).toEqual({ open: 0, needs_review: 0, proposed_corrections: 0 });
    expect(await total()).toMatchObject({ income: '0.00', outcome: '0.00' });
    expect(await listed({ hidden: true })).toEqual([id]);
    expect(await row(id)).toMatchObject({
      hidden: true, counts_in_totals: false, category: before.category, tags: ['Trip'], comment: 'lunch',
    });

    await adjust(id, 'restore');
    const after = await row(id);
    expect(after.revision).toBe((before.revision as number) + 2);
    expect({ ...after, revision: before.revision, adjustment_history: [] }).toEqual(before);
    expect(await figures()).toEqual(totals);
  });

  it('keeps the link and what lies over a linked one, and its entry shows it as hidden', async () => {
    const made = await linked(line('120.00'), await one());
    const before = await row(made.id);

    await adjust(made.id, 'hide');

    expect(await row(made.id)).toMatchObject({ hidden: true, statement_links: before.statement_links, overrides: before.overrides });
    const [item] = (await entriesOf(made.statementId)).items;
    expect(item.transactions).toEqual([expect.objectContaining({ id: made.id, hidden: true })]);
  });

  it('refuses a stale revision and a row that is hidden already, for a bank message as for an addition', async () => {
    const id = await one();
    const stale = await refused(ADJUST, adjustArgs(entryOf(id, 'hide', 9)));
    expect(stale.details).toEqual({ stale: [{ field: 'adjustments[0]', transaction_id: id, current_revision: 1 }] });
    await adjust(id, 'hide');
    const again = await refused(ADJUST, adjustArgs(entryOf(id, 'hide', 2)));
    expect(again.details).toEqual({ no_change: [{ field: 'adjustments[0]', transaction_id: id, hidden: true }] });
  });

  it('refuses one that others are duplicates of', async () => {
    const id = await one('120.00');
    const copy = await one('121.00');
    await ok('classify_transactions', { duplicates: [{ transaction_id: copy, duplicate_of: id }] });
    const error = await refused(ADJUST, adjustArgs(entryOf(id, 'hide', (await row(id)).revision as number)));
    expect(error.details).toEqual({ pointed_to: [{ field: 'adjustments[0]', transaction_id: id, duplicates: [copy] }] });
  });

  it('gives no hint or review to a purchase added from a statement while it is hidden', async () => {
    const statementId = await ofA(line('120.00', 'Starbucks'));
    const { token, items } = await entriesOf(statementId);
    const added = await ok('add_transactions', {
      statement_id: statementId, comparison_token: token, entries: [{ entry_id: items[0].entry.entry_id }], idempotency_key: randomUUID(),
    });
    const addedId = (added.transactions as Body[])[0].id as string;
    const id = await one('120.00');
    expect((await row(addedId)).possible_duplicates).toEqual([id]);

    await adjust(id, 'hide');
    expect((await row(addedId)).possible_duplicates).toEqual([]);
    expect(await review()).not.toContain(id);

    await adjust(id, 'restore');
    expect((await row(addedId)).possible_duplicates).toEqual([id]);
    expect(await review()).toContain(id);
  });

  it('keeps one of two copies named by the other only while it is shown', async () => {
    const [first, second] = [await one('120.00'), await one('121.00')];
    sql((db) => db.prepare('UPDATE ledger_messages SET duplicate_group = 1').run());
    expect((await row(second)).possible_duplicates).toEqual([first]);

    await adjust(first, 'hide');
    expect((await row(second)).possible_duplicates).toEqual([]);
    expect((await row(first)).possible_duplicates).toEqual([second]);

    await adjust(first, 'restore');
    expect((await row(second)).possible_duplicates).toEqual([first]);
  });

  it('is a ledger_only alert without an action that hides it, while it has no entry', async () => {
    await one('120.00');
    const statementId = await ofA(line('500.00', 'Kiosk'));
    const items = (await ok(TOOL, { action: 'compare', statement_id: statementId }) as Body).items as Body[];
    expect(items.find((item) => item.entry === null)).toMatchObject({ result: 'ledger_only', automatic_action: null });
  });

  it('is a prior decision, not addable, when it is the only candidate of an entry', async () => {
    const id = await one('120.00');
    await adjust(id, 'hide');
    const statementId = await ofA(line('120.00', 'Starbucks'));
    const { token, items } = await entriesOf(statementId);
    expect(items[0]).toMatchObject({ result: 'prior_decision', reasons: ['hidden'], automatic_action: { allowed: false } });
    const all = (await ok(TOOL, { action: 'compare', statement_id: statementId }) as Body).items as Body[];
    expect(all.filter((item) => item.result === 'ledger_only')).toEqual([]);
    const refusal = await refused('add_transactions', {
      statement_id: statementId, comparison_token: token, entries: [{ entry_id: items[0].entry.entry_id }], idempotency_key: randomUUID(),
    });
    expect(refusal).toMatchObject({ details: { refused: [{ reason: 'not_addable' }] } });
  });

  it('counts the other side of a pair while one is hidden', async () => {
    const purchase = await one('100.00', { currency: 'USD' });
    const credit = await one('-100.00', { currency: 'USD', date: '2026-12-20' });
    change(credit, "direction = 'in'");
    await adjust(purchase, 'pair_refund', { refund_id: credit, refund_revision: (await row(credit)).revision });
    expect(await row(credit)).toMatchObject({ counts_in_totals: false });

    await adjust(purchase, 'hide');
    expect(await row(credit)).toMatchObject({ counts_in_totals: true });
    await adjust(purchase, 'restore');
    expect(await row(credit)).toMatchObject({ counts_in_totals: false });
  });
});

describe('the message of a hidden alert', () => {
  it('stays hidden and unchanged through a new read, a rate and a requested range', async () => {
    alert('120.00', { currency: 'USD', after: ' shop Coffee acct x1111 day 2026-12-10 now 120.00' });
    const [id] = await fetchedIds();
    await adjust(id, 'hide');

    rates = () => Promise.resolve(33);
    await retemplate(SECOND);
    await accounts({ action: 'request_range', provider: 'line', source_id: BANK, date_from: '2026-12-10', date_to: '2026-12-10' });

    expect(await row(id)).toMatchObject({ hidden: true, evidence_changed: false, merchant_code: 'Coffee' });
    expect(await ids()).not.toContain(id);
    expect(await review()).not.toContain(id);
    expect(await total()).toMatchObject({ outcome: '0.00' });
  });

  it.each<[string, Parameters<typeof changing>[0]]>([
    ['amount', { amount: '150.00' }], ['day', { day: '2026-12-12' }], ['account', { account: 'x2222' }],
  ])('flags another %s and finds the row in the review', async (_fact, later) => {
    const before = await total();
    const id = await hiddenThenReadAs(later);

    expect(await row(id)).toMatchObject({
      hidden: true, evidence_changed: true, needs_review: true, counts_in_totals: false,
    });
    expect(await review()).toContain(id);
    expect(await total()).toEqual(before);
  });

  it.each<[string, string, string]>([
    ['currency', 'debit', '<\\S+> PAY (?<original_amount>\\S+) \\S+ at (?<merchant>.+?) on (?<date>[0-9-]+) in (?<original_currency>\\S+)'],
    ['direction', 'credit', '<\\S+> PAY (?<original_amount>\\S+) (?<original_currency>\\S+) at (?<merchant>.+?) on (?<date>[0-9-]+) in \\S+'],
  ])('flags another %s', async (_fact, sign, pattern) => {
    alert('120.00', { after: ' in USD' });
    const [id] = await fetchedIds();
    await adjust(id, 'hide');

    const template = { chatMid: BANK, action: 'upsert', template: { name: 'pay', amount_sign: sign, pattern } };
    const { confirm_token } = await ok('manage_templates', template);
    await ok('manage_templates', { ...template, confirm_token });

    expect(await row(id)).toMatchObject({ hidden: true, evidence_changed: true, needs_review: true, counts_in_totals: false });
    expect(await review()).toContain(id);
  });

  it('asks nothing once the message says the old again', async () => {
    const id = await hiddenThenReadAs({ amount: '150.00' });
    await retemplate(TEMPLATE.pattern);
    expect(await row(id)).toMatchObject({ evidence_changed: false, needs_review: false });
    expect(await review()).not.toContain(id);
  });

  it('forgets the message at restore, which shows what it says now', async () => {
    const id = await hiddenThenReadAs({ amount: '150.00' });
    await adjust(id, 'restore');
    expect(await row(id)).toMatchObject({ evidence_changed: false, amount: '150.00', counts_in_totals: true });
    expect(sql((db) => db.prepare('SELECT * FROM ledger_message_evidence').all())).toEqual([]);
  });

  it('reports a checked alert once its correction is accepted', async () => {
    changing({ amount: '150.00' });
    const [id] = await fetchedIds();
    await classified(id);
    await adjust(id, 'hide');
    await retemplate(SECOND);

    const before = await row(id);
    expect(before).toMatchObject({ evidence_changed: false, needs_review: true });
    expect(await review()).toContain(id);
    await ok('classify_transactions', { corrections: [{ correction_id: before.correction.id, decision: 'accept' }] });
    expect(await row(id)).toMatchObject({ evidence_changed: true, needs_review: true, amount: '150.00' });
  });

  it('leaves the review after a rejected correction', async () => {
    changing({ amount: '150.00' });
    const [id] = await fetchedIds();
    await classified(id);
    await adjust(id, 'hide');
    await retemplate(SECOND);

    const { correction } = await row(id);
    await ok('classify_transactions', { corrections: [{ correction_id: correction.id, decision: 'reject' }] });
    await ok('ledger_status');

    expect(await row(id)).toMatchObject({ evidence_changed: false, needs_review: false, correction: null });
    expect(await review()).not.toContain(id);
  });

  it('keeps an identifier that becomes a card later', async () => {
    const id = await one('120.00', { account: 'x0000' });
    await adjust(id, 'hide');
    await accounts({ action: 'add_card', provider: 'line', account_id: state.bank, name: 'C', identifier: 'x0000' });
    expect(await row(id)).toMatchObject({ evidence_changed: false });
  });

  it('stays in the review when a linked alert with changed evidence is hidden', async () => {
    const made = await linked(line('120.00'), await one());
    change(made.id, 'amount = 15000');
    await adjust(made.id, 'hide');
    expect(await review()).toContain(made.id);
  });

  it('is found by the review only', async () => {
    const id = await hiddenThenReadAs({ amount: '150.00' });
    expect(await review()).toEqual([id]);
    expect(await ids()).toEqual([]);
    expect(await listed({ evidence_changed: true })).toEqual([]);
    expect(await listed({ needs_review: true, hidden: false })).toEqual([]);
  });

  /** An alert that the template of `SECOND` reads as `later` says; its id. */
  async function changingOne(later: Parameters<typeof changing>[0]): Promise<string> {
    const before = await fetchedIds();
    changing(later, Date.parse('2026-12-10T05:00:00Z') + before.length * 60_000);
    return (await fetchedIds()).find((id) => !before.includes(id))!;
  }

  it('counts in ledger_status as in its lists', async () => {
    const changed = await changingOne({ amount: '150.00' });
    const open_ = await changingOne({ shop: 'Tops' });
    const checked = await changingOne({ amount: '160.00' });
    await classified(checked);
    for (const id of [changed, open_, checked]) await adjust(id, 'hide');
    await retemplate(SECOND);

    const found = await counts();
    expect(found).toEqual({ open: 0, needs_review: 2, proposed_corrections: 1 });
    expect(found).toEqual({
      open: (await listed({ state: 'open' })).length, needs_review: (await review()).length,
      proposed_corrections: (await listed({ needs_review: true, state: 'checked' })).length,
    });
  });
});


describe('an alert that is hidden and marked', () => {
  /** A row that both decisions remember, with another amount by now. */
  async function both(): Promise<string> {
    const [id, other] = [await one('120.00'), await one('121.00')];
    await ok('classify_transactions', { duplicates: [{ transaction_id: id, duplicate_of: other }] });
    await adjust(id, 'hide');
    change(id, 'amount = 15000');
    return id;
  }

  it('keeps the evidence of the other decision when the mark is taken off', async () => {
    const id = await both();
    await ok('classify_transactions', { duplicates: [{ transaction_id: id, duplicate_of: null }] });
    expect(await row(id)).toMatchObject({ hidden: true, evidence_changed: true });
  });

  it('keeps the evidence of the other decision when it is restored', async () => {
    const id = await both();
    await adjust(id, 'restore');
    expect(await row(id)).toMatchObject({ hidden: false, evidence_changed: true });
  });

  it('asks the message and not the adopted amount', async () => {
    const id = await one('3485.00');
    const made = await linked(line('3495.00', 'Starbucks', { original_amount: '100.00', original_currency: 'USD' }), id);
    await adjust(id, 'set_settlement', { link_id: made.linkId, adopt_original: true, owner_confirmed: true });
    const other = await one('10.00', { date: '2026-12-20' });
    await adjust(id, 'hide');
    await ok('classify_transactions', { duplicates: [{ transaction_id: id, duplicate_of: other }] });
    expect(await row(id)).toMatchObject({ amount: '100.00', evidence_changed: false });

    await adjust(id, 'unset_settlement');
    expect(await row(id)).toMatchObject({ amount: '3485.00', evidence_changed: false });
  });
});

describe('keys and logs of a hiding', () => {
  it('answers a repeated key again and refuses it with other arguments', async () => {
    const id = await one();
    const entry = entryOf(id, 'hide', (await row(id)).revision as number);
    const call = adjustArgs(entry);
    const answer = await ok(ADJUST, call);
    expect(await ok(ADJUST, call)).toEqual(answer);
    expect((await row(id)).adjustment_history).toHaveLength(1);
    expect((await refused(ADJUST, { ...call, adjustments: [{ ...entry, reason: 'other' }] })).code).toBe('conflict');
  });

  it('writes no reason, evidence, amount or merchant to the log', async () => {
    const logged = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const id = await one('4321.00', { merchant: 'Secretshop' });
    await adjust(id, 'hide', { reason: 'Hidden motive.', evidence: 'Private slip.' });
    expect(logged.mock.calls.map((call) => String(call[0])).join('')).not.toMatch(/motive|Private|4321|432100|Secretshop/);
  });
});
