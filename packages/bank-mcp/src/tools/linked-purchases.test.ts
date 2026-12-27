import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import {
  type Args, BANK, TOOL, accounts, alert, asOwner, close, compare, fetched, line, ok, open, ofA, refused, saved, say, sql, start,
  state, stop,
  startRegex, stopRegex,
} from './statement-test-support';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

beforeAll(startRegex);
afterAll(stopRegex);

beforeEach(async () => {
  await start(vi.fn<() => Promise<number | null>>().mockResolvedValue(null));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stop();
});

const rows = async (args: Args = {}): Promise<Body[]> => (await ok('list_transactions', args)).transactions as Body[];
const row = async (id: string): Promise<Body> => (await rows({ transaction_ids: [id] }))[0];
const count = (): number => sql((db) => db.prepare('SELECT count(*) FROM ledger_transactions').pluck().get() as number);
const links = (): unknown[] => sql((db) => db.prepare("SELECT * FROM ledger_statement_matches WHERE state = 'active'").all());

/** The entries of a statement as the comparison shows them, in the order of saving. */
async function entries(statementId: string): Promise<{ token: string; items: Body[] }> {
  const answer = await compare(statementId) as Body;
  return { token: answer.comparison_token as string, items: (answer.items as Body[]).filter((item) => item.entry !== null) };
}

interface Pair { entry: number; transaction: string; confirmed?: string }

/** The arguments of a `link` of entries by their place, with the token of a comparison of now. */
async function linkArgs(statementId: string, ...pairs: Pair[]): Promise<Args> {
  const { token, items } = await entries(statementId);
  return {
    action: 'link', statement_id: statementId, comparison_token: token, idempotency_key: randomUUID(),
    links: pairs.map(({ entry, transaction, confirmed }) => ({
      entry_id: items[entry].entry.entry_id as string, transaction_id: transaction,
      ...(confirmed === undefined ? {} : { owner_confirmed: true, reason: confirmed }),
    })),
  };
}

const link = async (statementId: string, ...pairs: Pair[]): Promise<Body[]> =>
  (await ok(TOOL, await linkArgs(statementId, ...pairs))).linked as Body[];

async function unlinkArgs(statementId: string, linked: Body, more: Args = {}): Promise<Args> {
  return {
    action: 'unlink', statement_id: statementId, comparison_token: (await entries(statementId)).token, link_id: linked.link_id as string,
    expected_revision: linked.link_revision as number, reason: 'Not this purchase.', idempotency_key: randomUUID(), ...more,
  };
}

const unlink = async (statementId: string, linked: Body): Promise<Body> => ok(TOOL, await unlinkArgs(statementId, linked));

/** The transaction ids of what the alerts give, by amount, and as sent for one amount. */
const ids = async (): Promise<string[]> =>
  (await fetched()).sort((a, b) => (a.amount as number) - (b.amount as number)).map((one) => one.id as string);

async function classified(id: string): Promise<void> {
  await ok('manage_categories', { action: 'add_category', name: 'Food' });
  await ok('manage_categories', { action: 'add_tag', name: 'Trip' });
  await ok('classify_transactions', {
    answers: [{ transaction_id: id, category: 'Food' }], tags: [{ add: ['Trip'], transaction_ids: [id] }],
    comments: [{ transaction_id: id, text: 'lunch' }],
  });
}

/** Saves a template over the one of the chat, so that open messages are read again. */
async function retemplate(pattern: string): Promise<void> {
  const change = { chatMid: BANK, action: 'upsert', template: { name: 'pay', amount_sign: 'debit', pattern } };
  const { confirm_token } = await ok('manage_templates', change);
  await ok('manage_templates', { ...change, confirm_token });
}

/** Reads the second half of `changing` in place of the first. */
const SECOND = '<\\S+> PAY \\S+ (?<original_currency>\\S+) at .+? on \\S+ shop (?<merchant>\\S+) acct (?<account>\\S+) '
  + 'day (?<date>[0-9-]+) now (?<original_amount>\\S+)';

interface Later { first?: string; shop?: string; account?: string; day?: string; amount?: string }

/** An alert of x1111, or of `first`, 120.00 THB at Starbucks on 10 December, with what a later template reads out of it. */
function changing(later: Later = {}, sentAt?: number): void {
  const { first, shop = 'Starbucks', account = 'x1111', day = '2026-12-10', amount = '120.00' } = later;
  alert('120.00', { account: first, after: ` shop ${shop} acct ${account} day ${day} now ${amount}`, sentAt });
}

const adjustArgs = (id: string, revision: number, operation: string, more: Args = {}): Args => ({
  adjustments: [{ transaction_id: id, expected_revision: revision, operation, reason: 'r', evidence: 'e', ...more }],
  idempotency_key: randomUUID(),
});

describe('linked purchase scenario 1: links', () => {
  it('links two bills of two cycles one to one, and lists and figures find them', async () => {
    alert('120.00', { date: '2026-11-10' });
    alert('130.00');
    const [first, second] = await ids();
    const november = await saved(
      [[state.cardA, [line('120.00', 'Starbucks', { transaction_date: '2026-11-10', posting_date: '2026-11-11' })]]],
      { statement_date: '2026-12-05', period_from: '2026-11-06', period_to: '2026-12-05' },
    );
    const december = await ofA(line('130.00'));
    const before = count();

    const [one] = await link(november, { entry: 0, transaction: first });
    const [two] = await link(december, { entry: 0, transaction: second });

    expect(one).toMatchObject({ transaction_id: first, link_revision: 1, date: '2026-11-10', card_id: state.cardA });
    expect(count()).toBe(before);
    expect((await rows({ filter: { has_statement_link: true } })).map((found) => found.id)).toEqual([first, second]);
    expect((await rows({ filter: { statements: [december] } })).map((found) => found.id)).toEqual([second]);
    expect((await row(second)).statement_links).toEqual([{
      link_id: two.link_id, revision: 1, statement_id: december, statement_date: '2027-01-05', entry_id: two.entry_id,
      linked_at: state.now,
    }]);
    const figures = await ok('analyze_transactions', { filter: { statements: [november] } }) as Body;
    expect(JSON.stringify(figures)).toContain('120.00');
    expect(JSON.stringify(figures)).not.toContain('130.00');
    expect((await entries(december)).items[0]).toMatchObject({
      result: 'prior_decision', reasons: ['linked'], link: { link_id: two.link_id, revision: 1 },
    });
  });

  it('refuses a stale token, what is not the owner\'s or of another chat, and an ambiguous pair, and stores nothing', async () => {
    alert('80.00', { merchant: 'Coffee' });
    alert('80.00', { merchant: 'Coffee' });
    const [mine] = await ids();
    await ok('manage_accounts', { action: 'add_source', provider: 'line', source_id: 'c-other' });
    const account = (await accounts({ action: 'add_account', provider: 'line', source_id: 'c-other', name: 'Other' }) as Body).account;
    const elsewhere = ((await ok('add_transactions', {
      transactions: [{ account_id: account.id, date: '2026-12-10', description: 'Coffee', direction: 'out', amount: '80.00', currency: 'THB' }],
      idempotency_key: randomUUID(),
    }) as Body).transactions as Body[])[0].id as string;
    const statementId = await ofA(line('80.00', 'Coffee'));
    const before = sql((db) => db.prepare('SELECT * FROM ledger_transactions ORDER BY seq').all());
    const good = await linkArgs(statementId, { entry: 0, transaction: mine, confirmed: 'Seen on the receipt.' });
    const entry = (good.links as Body[])[0].entry_id as string;

    expect(await refused(TOOL, { ...good, comparison_token: 'old' })).toMatchObject({
      code: 'conflict', details: { reason: 'stale_comparison' },
    });
    expect(await refused(TOOL, { ...good, links: [{ entry_id: entry, transaction_id: 'nobody' }] })).toMatchObject({
      code: 'not_found', details: { field: 'links[0].transaction_id' },
    });
    expect(await refused(TOOL, await linkArgs(statementId, { entry: 0, transaction: elsewhere, confirmed: 'x' }))).toMatchObject({
      code: 'conflict', details: { refused: [{ transaction_id: elsewhere, reason: 'wrong_source' }] },
    });
    expect(await refused(TOOL, await linkArgs(statementId, { entry: 0, transaction: mine }))).toMatchObject({
      code: 'conflict', details: { refused: [{ field: 'links[0]', reason: 'not_certain', result: 'ambiguous' }] },
    });
    expect(links()).toEqual([]);
    expect(sql((db) => db.prepare('SELECT * FROM ledger_transactions ORDER BY seq').all())).toEqual(before);
  });

  it('refuses every link of an overlapping bill, also a confirmed one', async () => {
    alert('120.00');
    const [id] = await ids();
    const statementId = await ofA(line('120.00'));
    await saved([[state.cardA, [line('1.00', 'Other')]]], { statement_date: '2027-01-04' });
    expect(await refused(TOOL, await linkArgs(statementId, { entry: 0, transaction: id, confirmed: 'Mine.' }))).toMatchObject({
      code: 'conflict', details: { reason: 'blocked', blocked_by: ['overlap'] },
    });
    expect(links()).toEqual([]);
  });
});

describe('linked purchase scenario 2: account and date', () => {
  it('gives an unassigned alert the card, day and time of the bill and keeps the rest', async () => {
    alert('120.00', { account: 'x0000', date: '2026-12-11', sentAt: Date.parse('2026-12-10T17:20:00Z') });
    const [id] = await ids();
    await classified(id);
    const before = await row(id);
    expect(before).toMatchObject({ account: null, card: null, date: '2026-12-11' });
    const statementId = await ofA(line('120.00', 'Starbucks', { transaction_time: '23:55' }));

    await link(statementId, { entry: 0, transaction: id, confirmed: 'The owner knows the purchase.' });

    const after = await row(id);
    expect(after).toMatchObject({
      account: { id: state.bank }, card: { id: state.cardA }, date: '2026-12-10', occurred_at: Date.parse('2026-12-10T16:55:00Z'),
      origin: before.origin, category: 'Food', tags: ['Trip'], comment: 'lunch', amount: '120.00', state: before.state,
      overrides: { purchase: { date: '2026-12-11', occurred_at: before.occurred_at }, assigned: true },
    });
  });

  it('takes a day without a time over another day without one, and no date from a posting date', async () => {
    alert('120.00', { date: '2026-12-11' });
    alert('130.00', { date: '2026-12-11' });
    const [dated, posted] = await ids();
    const statementId = await ofA(line('120.00'), line('130.00', 'Starbucks', { transaction_date: undefined }));

    await link(statementId, { entry: 0, transaction: dated }, { entry: 1, transaction: posted, confirmed: 'Posting only.' });

    expect(await row(dated)).toMatchObject({ date: '2026-12-10', occurred_at: null });
    expect(await row(posted)).toMatchObject({ date: '2026-12-11', overrides: { purchase: null } });
  });

  it('assigns a row of no account to a card of its source and to none of another', async () => {
    alert('120.00', { account: 'x0000' });
    const [id] = await ids();
    await ok('manage_accounts', { action: 'add_source', provider: 'line', source_id: 'c-other' });
    const other = (await accounts({ action: 'add_account', provider: 'line', source_id: 'c-other', name: 'Other' }) as Body).account;
    const { revision } = await row(id);

    const wrong = await refused('adjust_transactions', adjustArgs(id, revision, 'assign', { account_id: other.id }));
    expect(wrong).toMatchObject({ code: 'conflict' });
    expect(JSON.stringify(wrong.details)).toContain('wrong_source');
    await ok('adjust_transactions', adjustArgs(id, revision, 'assign', { card_id: state.cardA }));
    expect(await row(id)).toMatchObject({ account: { id: state.bank }, card: { id: state.cardA }, overrides: { assigned: true } });
  });
});

describe('linked purchase scenario 3: new evidence and unlink', () => {
  it('keeps date and account through a template change and an accepted correction', async () => {
    const later = { first: 'x0000', account: 'x2222', day: '2026-12-12' };
    changing({ ...later, shop: 'Coffee' }, Date.parse('2026-12-10T05:00:00Z'));
    changing({ ...later, shop: 'Tops' }, Date.parse('2026-12-10T05:01:00Z'));
    const [open_, checked] = await ids();
    await classified(checked);
    const statementId = await ofA(line('120.00'), line('120.00'));
    await link(statementId,
      { entry: 0, transaction: open_, confirmed: 'First.' }, { entry: 1, transaction: checked, confirmed: 'Second.' });

    await retemplate(SECOND);

    expect(await row(open_)).toMatchObject({
      date: '2026-12-10', card: { id: state.cardA }, merchant_code: 'Coffee', overrides: { purchase: { date: '2026-12-12' } },
    });
    const { correction } = await row(checked);
    expect(correction).not.toBeNull();
    await ok('classify_transactions', { corrections: [{ correction_id: correction.id, decision: 'accept' }] });
    expect(await row(checked)).toMatchObject({
      date: '2026-12-10', card: { id: state.cardA }, merchant_code: 'Tops', overrides: { purchase: { date: '2026-12-12' } },
    });
  });

  it('flags another amount, and an unlink shows what the message says by then', async () => {
    changing({ day: '2026-12-11', amount: '150.00' });
    const [id] = await ids();
    const statementId = await ofA(line('120.00'));
    const [linked] = await link(statementId, { entry: 0, transaction: id, confirmed: 'Mine.' });

    await retemplate(SECOND);

    expect(await row(id)).toMatchObject({ amount: '150.00', date: '2026-12-10', evidence_changed: true, needs_review: true });
    expect((await rows({ filter: { needs_review: true } })).map((found) => found.id)).toContain(id);
    expect((await entries(statementId)).items[0].reasons).toEqual(['linked', 'evidence_changed']);

    const args = await unlinkArgs(statementId, linked);
    const answer = await ok(TOOL, args);
    expect(answer).toMatchObject({ transaction_id: id, link_revision: 2, date: '2026-12-11' });
    expect(await row(id)).toMatchObject({
      date: '2026-12-11', amount: '150.00', evidence_changed: false, statement_links: [], card: { id: state.cardA },
    });
    const asked = state.asked.length;
    expect(await ok(TOOL, args)).toEqual(answer);
    expect(state.asked).toHaveLength(asked);
    expect(await refused(TOOL, await unlinkArgs(statementId, linked))).toMatchObject({
      code: 'conflict', details: { reason: 'stale_link', current_revision: 2, active: false },
    });
  });

  it('removes only the account that the link set, and links again only with the owner', async () => {
    alert('120.00', { account: 'x0000' });
    const [id] = await ids();
    const statementId = await ofA(line('120.00'));
    const pair = { entry: 0, transaction: id, confirmed: 'Mine.' };
    const [linked] = await link(statementId, pair);
    await unlink(statementId, linked);

    expect(await row(id)).toMatchObject({ account: null, card: null });
    expect(await refused(TOOL, await linkArgs(statementId, { entry: 0, transaction: id }))).toMatchObject({
      code: 'conflict', details: { refused: [{ reason: 'not_certain', reasons: expect.arrayContaining(['pairing_rejected']) as string[] }] },
    });
    const [again] = await link(statementId, pair);
    expect(again).toMatchObject({ link_id: linked.link_id, link_revision: 3 });
    expect(await refused(TOOL, await unlinkArgs(statementId, linked))).toMatchObject({
      code: 'conflict', details: { reason: 'stale_link', current_revision: 3, active: true },
    });
  });
});

describe('linked purchase scenario 4: deletion and revert', () => {
  it('keeps what a deleted statement left, until the owner reverts it', async () => {
    alert('120.00', { account: 'x0000', date: '2026-12-11' });
    const [id] = await ids();
    await classified(id);
    const statementId = await ofA(line('120.00'));
    const total = count();
    await link(statementId, { entry: 0, transaction: id, confirmed: 'Mine.' });
    const linked = await row(id);

    const plan = await ok(TOOL, { action: 'delete', statement_id: statementId }) as Body;
    await ok(TOOL, {
      action: 'delete', statement_id: statementId, confirm_token: plan.confirm_token, expected_revision: plan.current_revision,
      idempotency_key: randomUUID(),
    });

    const [left] = await rows({ transaction_ids: [id], include_adjustment_history: true });
    expect(left).toMatchObject({
      date: '2026-12-10', account: { id: state.bank }, card: { id: state.cardA }, category: 'Food', comment: 'lunch', origin: linked.origin,
      statement_links: [],
    });
    expect((left.adjustment_history as Body[]).map((step) => step.operation)).toEqual(['link', 'statement_deleted']);
    const old = await refused('adjust_transactions', adjustArgs(id, linked.revision, 'revert'));
    expect(old).toMatchObject({ code: 'conflict' });
    await ok('adjust_transactions', adjustArgs(id, left.revision, 'revert'));
    expect(await row(id)).toMatchObject({ date: '2026-12-11', account: null, card: null });
    expect(count()).toBe(total);
  });
});

describe('links through the tool', () => {
  it('answers a retried link without a second fetch', async () => {
    alert('120.00');
    const [id] = await ids();
    const statementId = await ofA(line('120.00'));
    const args = await linkArgs(statementId, { entry: 0, transaction: id });
    const answer = await ok(TOOL, args);
    const asked = state.asked.length;
    expect(await ok(TOOL, args)).toEqual(answer);
    expect(state.asked).toHaveLength(asked);
  });

  it('refuses the token of a comparison that a new message changed, and keeps the message', async () => {
    alert('120.00');
    const [id] = await ids();
    const statementId = await ofA(line('120.00'));
    const args = await linkArgs(statementId, { entry: 0, transaction: id });
    alert('120.00');
    const before = count();
    expect(await refused(TOOL, args)).toMatchObject({ code: 'conflict', details: { reason: 'stale_comparison' } });
    expect(count()).toBe(before + 1);
    expect(links()).toEqual([]);
  });

  it('refuses a link when the fetch before it fails', async () => {
    alert('120.00');
    const [id] = await ids();
    const statementId = await ofA(line('120.00'));
    const args = await linkArgs(statementId, { entry: 0, transaction: id });
    state.lineDown = true;
    expect(await refused(TOOL, args)).toMatchObject({ code: 'conflict', details: { reason: 'stale_comparison' } });
    expect(links()).toEqual([]);
  });

  it('matches the only other purchase that fits once a link is taken back', async () => {
    alert('120.00');
    alert('120.00', { sentAt: Date.parse('2026-12-10T06:00:00Z') });
    const [first, second] = await ids();
    const statementId = await ofA(line('120.00'));
    const [linked] = await link(statementId, { entry: 0, transaction: first, confirmed: 'Mine.' });
    await unlink(statementId, linked);

    const [item] = (await entries(statementId)).items;
    expect(item).toMatchObject({ result: 'matched', automatic_action: { action: 'link', allowed: true } });
    expect((item.transactions as Body[]).map((found) => found.id)).toEqual([second]);
    expect(await refused(TOOL, await linkArgs(statementId, { entry: 0, transaction: first }))).toMatchObject({
      code: 'conflict', details: { refused: [{ reason: 'not_certain' }] },
    });
  });

  it('keeps the links of one owner from another', async () => {
    alert('120.00');
    const [theirs] = await ids();
    const alice = await ofA(line('120.00'));
    const [linked] = await link(alice, { entry: 0, transaction: theirs });

    asOwner('u-bob');
    await ok('manage_accounts', {
      action: 'add_source', provider: 'line', source_id: BANK, base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
      review_from: '2026-05-01',
    });
    const account = (await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Bob' }) as Body).account;
    const bob = await saved([[null, [line('120.00')]]], { account_id: account.id });
    const args = await linkArgs(bob, { entry: 0, transaction: theirs });
    expect(await refused(TOOL, args)).toMatchObject({ code: 'not_found', details: { field: 'links[0].transaction_id' } });
    expect(await refused(TOOL, { ...args, statement_id: alice })).toMatchObject({ code: 'not_found' });
    expect(await refused(TOOL, await unlinkArgs(bob, linked))).toMatchObject({ code: 'not_found', details: { field: 'link_id' } });
    expect(links()).toHaveLength(1);
  });

  it('reads links while the writes are off, and refuses to change them', async () => {
    alert('120.00');
    alert('130.00');
    const [first, second] = await ids();
    const statementId = await ofA(line('120.00'), line('130.00'));
    const [linked] = await link(statementId, { entry: 0, transaction: first });
    await close();
    await open({ reconciliationWrites: false });

    expect((await row(first)).statement_links).toHaveLength(1);
    expect((await entries(statementId)).items[0].link).toEqual({ link_id: linked.link_id, revision: 1 });
    const off = { code: 'conflict', details: { reason: 'writes_disabled' } };
    const asked = state.asked.length;
    const args = await linkArgs(statementId, { entry: 1, transaction: second });
    const compared = state.asked.length;
    expect(await refused(TOOL, args)).toMatchObject(off);
    expect(state.asked).toHaveLength(compared);
    expect(compared).toBeGreaterThan(asked);
    expect(await refused(TOOL, await unlinkArgs(statementId, linked))).toMatchObject(off);
  });

  it('writes no reason, description, amount or merchant to the log', async () => {
    const logged = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    say('<x1111> PAY 4321.00 THB at Secretshop on 2026-12-10');
    const [id] = await ids();
    const statementId = await ofA(line('4321.00', 'PRIVATE PURCHASE'));
    const [linked] = await link(statementId, { entry: 0, transaction: id, confirmed: 'Hidden motive.' });
    await ok(TOOL, await unlinkArgs(statementId, linked, { reason: 'Other motive.' }));
    const output = logged.mock.calls.map((call) => String(call[0])).join('');
    expect(output).not.toMatch(/motive|PRIVATE|4321|432100|Secretshop/);
  });

  it('refuses a card number in a reason', async () => {
    alert('120.00');
    const [id] = await ids();
    const statementId = await ofA(line('120.00'));
    const args = await linkArgs(statementId, { entry: 0, transaction: id, confirmed: 'Card 4111 1111 1111 1111' });
    expect(await refused(TOOL, args)).toMatchObject({ code: 'invalid_argument', details: { field: 'links[0].reason' } });
    const bad = await unlinkArgs(statementId, { link_id: 'l', link_revision: 1 }, { reason: 'Card 4111 1111 1111 1111' });
    expect(await refused(TOOL, bad)).toMatchObject({ code: 'invalid_argument', details: { field: 'reason' } });
    expect(links()).toEqual([]);
  });
});

describe('what a link leaves behind', () => {
  /** Deletes a statement in its two calls; returns both answers. */
  async function remove(statementId: string): Promise<[Body, Body]> {
    const plan = await ok(TOOL, { action: 'delete', statement_id: statementId }) as Body;
    const done = await ok(TOOL, {
      action: 'delete', statement_id: statementId, confirm_token: plan.confirm_token, expected_revision: plan.current_revision,
      idempotency_key: randomUUID(),
    }) as Body;
    return [plan, done];
  }

  const historyOf = async (id: string): Promise<Body[]> =>
    (await rows({ transaction_ids: [id], include_adjustment_history: true }))[0].adjustment_history as Body[];

  it('keeps a link and an unlink in the history, with who, why and the values', async () => {
    alert('120.00', { account: 'x0000', date: '2026-12-11' });
    const [id] = await ids();
    const statementId = await ofA(line('120.00'));
    const [linked] = await link(statementId, { entry: 0, transaction: id, confirmed: 'Mine.' });
    await unlink(statementId, linked);

    expect(await historyOf(id)).toMatchObject([
      {
        operation: 'link', actor: 'owner', reason: 'Mine.', evidence: `Statement entry ${linked.entry_id as string}`,
        old_values: { linked: false, date: '2026-12-11', account_id: null },
        new_values: { linked: true, date: '2026-12-10', account_id: state.bank },
      },
      {
        operation: 'unlink', actor: 'owner', reason: 'Not this purchase.',
        old_values: { linked: true, date: '2026-12-10', account_id: state.bank },
        new_values: { linked: false, date: '2026-12-11', account_id: null },
      },
    ]);
  });

  it('counts the links of a deletion and changes no row or figure', async () => {
    alert('120.00', { account: 'x0000' });
    alert('130.00');
    const [first, second] = await ids();
    const statementId = await ofA(line('120.00'), line('130.00'));
    await link(statementId, { entry: 0, transaction: first, confirmed: 'Mine.' }, { entry: 1, transaction: second });
    expect((await historyOf(second))[0]).toMatchObject({ operation: 'link', actor: 'agent' });
    const seen = async (): Promise<unknown> => [
      (await rows()).map(({ date, account, origin, category, amount }) => ({ date, account, origin, category, amount })),
      (await ok('analyze_transactions', { group_by: ['category'] }) as Body).total,
    ];
    const before = await seen();

    const [plan, done] = await remove(statementId);

    expect([plan.would_delete.links, plan.warnings.length, done.links]).toEqual([2, 3, 2]);
    expect(await seen()).toEqual(before);
  });

  it('leaves no text of a linked statement in the file', async () => {
    alert('120.00');
    const [id] = await ids();
    const statementId = await ofA(line('120.00', 'Starbucks PRIVATEWORDS'));
    await link(statementId, { entry: 0, transaction: id });
    const held = async (): Promise<boolean> => {
      await close();
      const bytes = readFileSync(state.dbPath);
      await open();
      return bytes.includes('PRIVATEWORDS');
    };
    expect(await held()).toBe(true);
    await remove(statementId);
    expect(await held()).toBe(false);
  });

  it('gives the card of an assignment to the next comparison of its bill', async () => {
    alert('120.00', { account: 'x0000' });
    const [id] = await ids();
    const statementId = await ofA(line('120.00'));
    expect((await entries(statementId)).items[0].reasons).toEqual(['unassigned']);
    const { revision, merchant_code, amount } = await row(id);

    await ok('adjust_transactions', adjustArgs(id, revision, 'assign', { card_id: state.cardA }));

    expect(await row(id)).toMatchObject({ revision: revision + 1, merchant_code, amount });
    expect((await entries(statementId)).items[0]).toMatchObject({ result: 'matched', reasons: [] });
  });

  it('flags a checked linked row once its correction of the amount is accepted', async () => {
    changing({ amount: '150.00' });
    const [id] = await ids();
    await classified(id);
    const statementId = await ofA(line('120.00'));
    await link(statementId, { entry: 0, transaction: id });

    await retemplate(SECOND);
    const { correction, evidence_changed } = await row(id);
    expect(evidence_changed).toBe(false);
    await ok('classify_transactions', { corrections: [{ correction_id: correction.id, decision: 'accept' }] });

    expect(await row(id)).toMatchObject({ amount: '150.00', evidence_changed: true });
  });

  it('answers a stored link and unlink again with the writes off, and repeats no card number', async () => {
    const logged = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    alert('120.00');
    const [id] = await ids();
    const statementId = await ofA(line('120.00'));
    const refusedReason = await linkArgs(statementId, { entry: 0, transaction: id, confirmed: 'Card 4111 1111 1111 1111' });
    expect(JSON.stringify(await refused(TOOL, refusedReason))).not.toContain('4111');
    const linking = await linkArgs(statementId, { entry: 0, transaction: id });
    const linked = await ok(TOOL, linking) as Body;
    const unlinking = await unlinkArgs(statementId, linked.linked[0]);
    const unlinked = await ok(TOOL, unlinking);
    await close();
    await open({ reconciliationWrites: false });

    expect(await ok(TOOL, linking)).toEqual(linked);
    expect(await ok(TOOL, unlinking)).toEqual(unlinked);
    expect(logged.mock.calls.map((call) => String(call[0])).join('')).not.toContain('4111');
  });
});
