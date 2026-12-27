import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import {
  type Args, TOOL, alert, call, compare, line, ok, ofA, refused, saved, sql, start, state, stop,
} from './statement-test-support';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

const DAY_MS = 86_400_000;
let stderr: string;

beforeEach(async () => {
  stderr = '';
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  await start(vi.fn<() => Promise<number | null>>().mockResolvedValue(null));
});

afterEach(async () => {
  for (const text of ['Starbucks', 'Kiosk', 'Annual fee', '120.00', '25.00']) expect(stderr).not.toContain(text);
  vi.restoreAllMocks();
  await stop();
});

const rows = async (args: Args = {}): Promise<Body[]> => (await ok('list_transactions', args)).transactions as Body[];
const row = async (id: string): Promise<Body> => (await rows({ transaction_ids: [id] }))[0];
const stored = (): unknown[] => ['ledger_transactions', 'ledger_statement_matches', 'ledger_changes', 'ledger_classification_trace']
  .map((table) => sql((db) => db.prepare(`SELECT * FROM ${table}`).all()));
const count = (): number => sql((db) => db.prepare('SELECT count(*) FROM ledger_transactions').pluck().get() as number);
const totals = async (): Promise<Body> => (await ok('analyze_transactions', {}) as Body).total as Body;

/** The entries of a statement as the comparison shows them, in the order of saving. */
async function entries(statementId: string): Promise<{ token: string; items: Body[] }> {
  const answer = await compare(statementId) as Body;
  return { token: answer.comparison_token as string, items: (answer.items as Body[]).filter((item) => item.entry !== null) };
}

interface Named { entry: number; date?: string }

/** The arguments that add the entries at some places, with the token of a comparison of now. */
async function addArgs(statementId: string, ...named: Array<number | Named>): Promise<Args> {
  const { token, items } = await entries(statementId);
  return {
    statement_id: statementId, comparison_token: token, idempotency_key: randomUUID(),
    entries: named.map((one) => {
      const { entry, date } = typeof one === 'number' ? { entry: one, date: undefined } : one;
      return { entry_id: items[entry].entry.entry_id as string, ...(date === undefined ? {} : { date }) };
    }),
  };
}

const add = async (statementId: string, ...named: Array<number | Named>): Promise<Body> =>
  ok('add_transactions', await addArgs(statementId, ...named)) as Promise<Body>;
const addedIds = (answer: Body): string[] => (answer.transactions as Body[]).map((one) => one.id as string);

async function refusedEntries(args: Args): Promise<Body[]> {
  const before = stored();
  const error = await refused('add_transactions', args) as Body;
  expect(stored()).toEqual(before);
  expect(error.code).toBe('conflict');
  return error.details.refused as Body[];
}

const fee = (): Body => line('25.00', 'Annual fee', { transaction_date: undefined, posting_date: '2026-12-12' });
const missing = (): Body[] => [
  line('120.00'), line('120.00'), fee(), line('9.00', 'Kiosk', { direction: 'credit' }),
];
const ALL = [0, 1, { entry: 2, date: '2026-12-11' }, 3] as const;

describe('posted entry scenario 1: verified absences', () => {
  it('adds the postings of a bill that the ledger lacks, and no balance or total', async () => {
    const id = await ofA(...missing());
    const answer = await add(id, ...ALL);

    const added = answer.transactions as Body[];
    expect(added.map((one) => [one.amount, one.direction, one.origin, one.state])).toEqual([
      ['120.00', 'out', 'statement', 'unidentified'], ['120.00', 'out', 'statement', 'unidentified'],
      ['25.00', 'out', 'statement', 'unidentified'], ['9.00', 'in', 'statement', 'unidentified'],
    ]);
    expect(new Set(addedIds(answer)).size).toBe(4);
    expect(added.map((one) => one.statement_links.length)).toEqual([1, 1, 1, 1]);
    expect(await rows()).toHaveLength(4);
    expect(await totals()).toMatchObject({ outcome: '265.00', income: '9.00', count: 4 });
    expect((await entries(id)).items.map((item) => [item.result, item.reasons])).toEqual(Array(4).fill(['prior_decision', ['linked']]));
  });

  it('keeps the billed amount without a rate, and adds the second of two equal purchases', async () => {
    alert('120.00');
    const id = await ofA(
      line('349.50', 'Kiosk', { original_amount: '10.00', original_currency: 'USD' }), line('120.00'), line('120.00'),
    );
    const { items, token } = await entries(id);
    await ok(TOOL, {
      action: 'link', statement_id: id, comparison_token: token, idempotency_key: randomUUID(), links: [{
        entry_id: items[1].entry.entry_id, transaction_id: (await rows())[0].id, owner_confirmed: true, reason: 'Mine.',
      }],
    });
    const [abroad] = (await add(id, 0, 2)).transactions as Body[];
    expect(abroad).toMatchObject({ amount: '10.00', currency: 'USD', base_amount: '349.50', rate: null, converted: false });
    expect(count()).toBe(3);
  });

  it('refuses a possible duplicate, a draft and an overlapping bill', async () => {
    alert('120.00', { date: '2026-12-09' });
    alert('120.00', { date: '2026-12-11' });
    const doubtful = await ofA(line('120.00'), line('7.00', 'Kiosk'));
    expect(await refusedEntries(await addArgs(doubtful, 0, 1))).toMatchObject([
      { field: 'entries[0]', reason: 'not_addable', result: 'ambiguous' },
    ]);
    const draft = await saved([[state.cardA, [line('8.00', 'Kiosk')]]], {
      statement_date: '2026-11-05', period_from: '2026-10-06', period_to: '2026-11-05', page_count: 2,
    });
    expect((await refusedEntries(await addArgs(draft, 0)))[0].blocked_by).toContain('draft');
    await saved([[state.cardA, [line('1.00', 'Other')]]], { statement_date: '2027-01-04' });
    expect((await refusedEntries(await addArgs(doubtful, 1)))[0].blocked_by).toContain('overlap');
  });

  it('adds nothing when LINE cannot be reached', async () => {
    const id = await ofA(line('120.00'));
    const args = await addArgs(id, 0);
    state.lineDown = true;
    const before = stored();
    expect(await refused('add_transactions', args)).toMatchObject({ code: 'conflict' });
    expect(stored()).toEqual(before);
  });
});

describe('posted entry scenario 2: once', () => {
  it('answers a repeat two days later with the same transactions', async () => {
    const id = await ofA(line('120.00'), line('130.00'));
    const args = await addArgs(id, 0, 1);
    const first = await ok('add_transactions', args) as Body;
    state.asked = [];
    expect(await ok('add_transactions', args)).toEqual(first);
    expect(state.asked).toEqual([]);

    state.now += 2 * DAY_MS;
    expect(addedIds(await ok('add_transactions', args) as Body)).toEqual(addedIds(first));
    const reversed = { ...args, entries: [...(args.entries as Body[])].reverse(), idempotency_key: randomUUID(), comparison_token: 'old' };
    expect(addedIds(await ok('add_transactions', reversed) as Body)).toEqual([...addedIds(first)].reverse());
    expect(count()).toBe(2);
  });

  it('fetches the alert that arrived after the comparison, and refuses the old one', async () => {
    const id = await ofA(line('120.00'));
    const args = await addArgs(id, 0);
    alert('120.00');
    expect(await refused('add_transactions', args)).toMatchObject({ code: 'conflict', details: { reason: 'stale_comparison' } });
    expect((await rows()).map((one) => one.origin)).toEqual(['line']);
  });

  it('adds one transaction for two calls sent at once', async () => {
    const id = await ofA(line('120.00'));
    const args = await addArgs(id, 0);
    const [first, second] = await Promise.all(
      [args, { ...args, idempotency_key: randomUUID() }].map((one) => ok('add_transactions', one) as Promise<Body>),
    );
    expect(addedIds(second)).toEqual(addedIds(first));
    expect(count()).toBe(1);
  });

  it('refuses a call with an added entry and an absent one', async () => {
    const id = await ofA(line('120.00'), line('130.00'));
    const [one] = addedIds(await add(id, 0));
    expect(await refusedEntries(await addArgs(id, 0, 1))).toMatchObject([
      { field: 'entries[0]', reason: 'entry_linked', transaction_id: one },
    ]);
  });
});

async function merchant(): Promise<void> {
  await ok('manage_categories', { action: 'add_category', name: 'Food' });
  await ok('manage_merchants', { action: 'add_merchant', name: 'Starbucks', patterns: ['Starbucks*'], categories: ['Food'] });
}

const adjust = (id: string, revision: number, operation: string): Promise<unknown> => ok('adjust_transactions', {
  adjustments: [{ transaction_id: id, expected_revision: revision, operation, reason: 'r', evidence: 'e' }],
  idempotency_key: randomUUID(),
});

async function unlink(statementId: string, transaction: string): Promise<void> {
  const [link] = (await row(transaction)).statement_links as Body[];
  await ok(TOOL, {
    action: 'unlink', statement_id: statementId, comparison_token: (await entries(statementId)).token, link_id: link.link_id,
    expected_revision: link.revision, reason: 'Wrong.', idempotency_key: randomUUID(),
  });
}

async function remove(statementId: string): Promise<void> {
  const plan = await ok(TOOL, { action: 'delete', statement_id: statementId });
  await ok(TOOL, {
    action: 'delete', statement_id: statementId, confirm_token: plan.confirm_token, expected_revision: plan.current_revision,
    idempotency_key: randomUUID(),
  });
}

describe('posted entry scenario 3: after it', () => {
  it('categorises the added entries as every transaction', async () => {
    await merchant();
    const id = await ofA(line('120.00'), line('7.00', 'Kiosk'));
    const [known, unknown] = (await add(id, 0, 1)).transactions as Body[];
    expect([[known.state, known.category], [unknown.state, unknown.category]]).toEqual([['auto', 'Food'], ['unidentified', null]]);
    await ok('classify_transactions', {
      answers: [{ transaction_id: unknown.id, category: 'Food' }], comments: [{ transaction_id: known.id, text: 'lunch' }],
    });
    expect(await row(unknown.id as string)).toMatchObject({ state: 'checked', category: 'Food' });
  });

  it('keeps the facts over an unlink, hide and restore', async () => {
    const id = await ofA(line('120.00'));
    const [one] = addedIds(await add(id, 0));
    const before = await totals();
    await unlink(id, one);
    expect(await row(one)).toMatchObject({ amount: '120.00', origin: 'statement', statement_links: [] });
    expect(await totals()).toEqual(before);
    await adjust(one, 1 + 1, 'hide');
    expect((await totals()).count).toBe(0);
    await adjust(one, 3, 'restore');
    expect(await totals()).toEqual(before);
  });

  it('warns of a late alert until it is marked as the duplicate of the added row', async () => {
    const id = await ofA(line('120.00'));
    const [one] = addedIds(await add(id, 0));
    const earlier = (await entries(id)).token;
    const total = await totals();
    alert('120.00', { date: '2026-12-11' });
    const [late] = (await rows({ filter: { needs_review: true } })).filter((found) => found.origin === 'line');
    expect(late.possible_duplicates).toEqual([one]);
    expect((await row(one)).possible_duplicates).toEqual([late.id]);
    expect((await totals()).count).toBe((total.count as number) + 1);
    const now = await entries(id);
    expect(now.token).not.toBe(earlier);
    expect(now.items[0].reasons).toEqual(['linked', 'possible_double']);

    await ok('classify_transactions', { duplicates: [{ transaction_id: late.id, duplicate_of: one }] });
    expect((await totals()).outcome).toBe(total.outcome);
    expect((await row(one)).possible_duplicates).toEqual([]);
    expect((await entries(id)).items[0].reasons).toEqual(['linked']);
  });

  it('ends the review of a late alert that is acknowledged on its page, and keeps the hint', async () => {
    await merchant();
    const id = await ofA(line('120.00'));
    const [one] = addedIds(await add(id, 0));
    alert('120.00', { date: '2026-12-11' });
    const page = await ok('list_transactions', { filter: { needs_review: true } }) as Body;
    const [late] = (page.transactions as Body[]).filter((found) => found.origin === 'line');
    await ok('classify_transactions', { acknowledge: [page.ack_token] });
    expect((await rows({ filter: { needs_review: true } })).map((found) => found.id)).not.toContain(late.id);
    expect((await row(late.id as string)).possible_duplicates).toEqual([one]);
  });

  it('keeps the rows when the bill is deleted, and adds nothing when it is saved again', async () => {
    const id = await ofA(line('120.00'));
    await add(id, 0);
    const before = await totals();
    await remove(id);
    expect(await totals()).toEqual(before);
    const again = await ofA(line('120.00'));
    expect((await entries(again)).items[0].result).not.toBe('statement_only');
    expect((await refusedEntries(await addArgs(again, 0)))[0].reason).toBe('not_addable');
    expect(count()).toBe(1);
    expect(await call('add_transactions', await addArgs(again, 0))).toMatchObject({ isError: true });
  });
});
