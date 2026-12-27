import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import {
  type Args, TOOL, alert, call, close, compare, line, ok, ofA, open, refused, saved, sql, start, state, stop,
  startRegex, stopRegex,
} from './statement-test-support';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

const DAY_MS = 86_400_000;
let stderr: string;

beforeAll(startRegex);
afterAll(stopRegex);

async function openLedger(): Promise<void> {
  stderr = '';
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  await start(vi.fn<() => Promise<number | null>>().mockResolvedValue(null));
}

async function closeLedger(): Promise<void> {
  for (const text of ['Starbucks', 'Kiosk', 'Annual fee', '120.00', '25.00']) expect(stderr).not.toContain(text);
  vi.restoreAllMocks();
  await stop();
}

/** A new ledger for each test of the `describe` that calls this. */
function newLedgerForEach(): void {
  beforeEach(openLedger);
  afterEach(closeLedger);
}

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
  newLedgerForEach();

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
  newLedgerForEach();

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
  newLedgerForEach();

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

describe('posted entry scenario 4: refund pairs', () => {
  const NOVEMBER = { date_from: '2026-11-01', date_to: '2026-11-30' };
  const DECEMBER = { date_from: '2026-12-01', date_to: '2026-12-31' };
  const BOTH = { date_from: '2026-11-01', date_to: '2026-12-31' };
  const YEAR = { date_from: '2026-01-01', date_to: '2026-12-31' };

  async function byHand(amount: string, date: string, direction: 'in' | 'out' = 'out', description = 'Shop'): Promise<string> {
    const body = await ok('add_transactions', {
      transactions: [{ account_id: state.bank, card_id: state.cardA, date, description, direction, amount, currency: 'THB' }],
      idempotency_key: randomUUID(),
    });
    return (body.transactions as Body[])[0].id as string;
  }

  const paired = async (purchase: string, refund: string): Promise<unknown> => ok('adjust_transactions', {
    adjustments: [{
      transaction_id: purchase, expected_revision: (await row(purchase)).revision, operation: 'pair_refund', refund_id: refund,
      refund_revision: (await row(refund)).revision, reason: 'Sent back.', evidence: 'The owner said so.',
    }],
    idempotency_key: randomUUID(),
  });

  interface Books { bought: string; back: string; gift: string; returned: string; marked: string; points: string }

  /** A purchase of November with its refund of December, a pair inside December, a marked payment and points. */
  async function books(): Promise<Books> {
    await merchant();
    await ok('manage_categories', { action: 'add_tag', name: 'trip' });
    const found: Books = {
      bought: await byHand('500.00', '2026-11-20'), back: await byHand('500.00', '2026-12-05', 'in', 'Refund'),
      gift: await byHand('300.00', '2026-12-10'), returned: await byHand('300.00', '2026-12-12', 'in', 'Refund'),
      marked: await byHand('70.00', '2026-12-13'), points: await byHand('11.00', '2026-12-14', 'in', 'Points'),
    };
    await ok('classify_transactions', {
      answers: [
        { transaction_id: found.marked, category: 'Food', refunded: true }, { transaction_id: found.bought, category: 'Food' },
      ],
      tags: [{ add: ['trip'], transaction_ids: [found.bought, found.points] }],
    });
    await paired(found.bought, found.back);
    await paired(found.gift, found.returned);
    return found;
  }

  const analyzed = async (filter: Args, group_by?: string[]): Promise<Body> =>
    ok('analyze_transactions', { filter, ...(group_by ? { group_by, limit: 100 } : {}) }) as Promise<Body>;

  const listed = async (filter: Args): Promise<Body> =>
    ok('list_transactions', { filter, include_summary: true, limit: 200 }) as Promise<Body>;

  const sumOf = (found: Body[], direction: 'in' | 'out'): string => found
    .filter((one) => one.direction === direction).reduce((total, one) => total + Number(one.amount), 0).toFixed(2);

  /** The list of a filter has as many rows that count as the figures count, with the same sums. */
  async function listsWhatIsCounted(filter: Args, figures: Body, label: string): Promise<void> {
    const found = ((await listed(filter)).transactions as Body[]).filter((one) => one.counts_in_totals);
    expect([found.length, sumOf(found, 'in'), sumOf(found, 'out')], label)
      .toEqual([figures.count, figures.income, figures.outcome]);
  }

  async function checkGroups(base: Args, groups: Body[], label: string): Promise<void> {
    for (const group of groups) {
      const filter = { ...base, ...group.filter as Args };
      await listsWhatIsCounted(filter, group, `${label} ${JSON.stringify(group.filter)}`);
      await checkGroups(base, (group.groups ?? []) as Body[], label);
    }
  }

  async function checkAnswer(filter: Args, group_by: string[] | undefined): Promise<void> {
    const answer = await analyzed(filter, group_by);
    const label = `${JSON.stringify(filter)} by ${JSON.stringify(group_by ?? [])}`;
    await listsWhatIsCounted(answer.filter as Args, answer.total as Body, label);
    await checkGroups(answer.filter as Args, (answer.groups ?? []) as Body[], label);
    for (const beside of ['previous_period', 'previous_same_span'] as const) {
      const days = answer[beside] as Body | undefined;
      if (!days) continue;
      const counted = beside === 'previous_period' ? answer.total.previous as Body : days.total as Body;
      await listsWhatIsCounted(
        { ...answer.filter as Args, date_from: days.from, date_to: days.to }, counted, `${label} ${beside}`,
      );
    }
  }

  describe('the rows behind every figure', () => {
    // These tests only read, so they share one ledger.
    beforeAll(async () => {
      await openLedger();
      await books();
    });
    afterAll(closeLedger);

    const BREAKDOWNS = {
      'nothing or a place': [undefined, ['source'], ['account'], ['card']],
      'a name': [['category'], ['merchant'], ['currency'], ['tag']],
      'a day': [['day']],
      'a week': [['week']],
      'a longer time': [['month'], ['quarter'], ['year']],
      'a time and a name': [['month', 'category']],
      'a name and a time': [['category', 'month'], ['tag', 'month']],
    };
    const PERIODS = { NOVEMBER, DECEMBER, BOTH, YEAR, 'no period': {} };

    it.each(Object.entries(PERIODS).flatMap(([period, filter]) =>
      Object.entries(BREAKDOWNS).map(([by, breakdowns]) => ({ period, by, filter, breakdowns })))
      // The days of BOTH hold every row. A year only adds some hundred empty days, each with a list of its own.
      .filter(({ period, by }) => period !== 'YEAR' || by !== 'a day'),
    )('gives the rows behind every figure of $period by $by', async ({ filter, breakdowns }) => {
      for (const group_by of breakdowns) await checkAnswer(filter, group_by);
    });
  });

  describe('each on its own ledger', () => {
    newLedgerForEach();

    it('shows the purchase in November, the refund as income in December and neither over both', async () => {
      await books();
      const november = await analyzed(NOVEMBER);
      expect(november.total).toMatchObject({ outcome: '500.00', income: '0.00', count: 1 });
      const december = await analyzed(DECEMBER);
      expect(december.total).toMatchObject({ outcome: '0.00', income: '511.00', count: 2 });
      expect(december.total.previous).toMatchObject({ outcome: '500.00', income: '0.00', count: 1 });
      expect(december.left_out).toMatchObject([
        { reason: 'refunded', outcome: '70.00', count: 1 }, { reason: 'refund_pair', outcome: '300.00', income: '300.00', count: 2 },
      ]);
      for (const filter of [BOTH, {}]) {
        const answer = await analyzed(filter);
        expect(answer.total).toMatchObject({ outcome: '0.00', income: '11.00', count: 1 });
        expect(answer.left_out).toContainEqual(expect.objectContaining({ reason: 'refund_pair', count: 4 }));
        expect((await listed(filter)).summary).toMatchObject({ total: { outcome: '0.00', income: '11.00', count: 1 }, left_out: answer.left_out });
      }
      for (const group_by of [['month'], ['category'], ['month', 'category']]) {
        const answer = await analyzed(BOTH, group_by);
        const counted = (answer.groups as Body[]).reduce((sum, group) => sum + (group.count as number), 0);
        expect(counted, group_by.join()).toBe(1);
      }
    });

    it('judges each side by the days of the list, also for one category', async () => {
      const { bought, back } = await books();
      const counts = async (filter: Args, id: string): Promise<unknown> =>
        ((await listed(filter)).transactions as Body[]).find((one) => one.id === id)!.counts_in_totals;
      expect([await counts(NOVEMBER, bought), await counts(DECEMBER, back)]).toEqual([true, true]);
      expect([await counts(BOTH, bought), await counts(BOTH, back)]).toEqual([false, false]);
      const food = await analyzed({ ...BOTH, categories: ['Food'] });
      expect(food.total.count).toBe(0);
      expect(food.left_out).toContainEqual(expect.objectContaining({ reason: 'refund_pair', outcome: '500.00', count: 1 }));
      const of = await listed({ ...DECEMBER, report_period: { from: '2026-01-01', to: '2026-12-31' } });
      expect((of.transactions as Body[]).find((one) => one.id === back)!.counts_in_totals).toBe(false);
      const before = await analyzed({ ...DECEMBER, report_period: { from: '2026-01-01', to: '2026-12-31' } });
      expect(before.total.previous).toMatchObject({ outcome: '500.00' });
      expect(before.filter.report_period).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    });

    it('gives the rows behind the figures of a year and of a month that still runs', async () => {
      await books();
      const year = await analyzed(YEAR, ['category', 'month']);
      expect((year.groups as Body[])[0].groups[0].filter.report_period).toEqual({ from: '2026-01-01', to: '2026-12-31' });
      expect(year.filter.report_period).toBeUndefined();

      state.now = Date.parse('2026-12-20T05:00:00Z');
      await checkAnswer({ period: 'this_month' }, undefined);
      const span = await analyzed({ period: 'this_month' });
      expect(span.previous_same_span).toMatchObject({ from: '2026-11-01', to: '2026-11-20', total: { outcome: '500.00', count: 1 } });
    });

    it('reads everything with the writes off', async () => {
      const found = await books();
      const id = await ofA(line('120.00'), line('7.00', 'Kiosk'));
      const [one] = addedIds(await add(id, 0));
      alert('120.00', { date: '2026-12-11' });
      await rows();
      const read = async (): Promise<unknown[]> => [
        (await listed({})).transactions, await compare(id), await analyzed({}), await analyzed(DECEMBER, ['month']),
      ];
      const before = await read();
      const blocked = await addArgs(id, 1);
      await close();
      await open({ reconciliationWrites: false });
      const adjustment = async (operation: string, more: Args = {}): Promise<Args> => ({
        adjustments: [{
          transaction_id: found.bought, expected_revision: (await row(found.bought)).revision, operation,
          reason: 'r', evidence: 'e', ...more,
        }],
        idempotency_key: randomUUID(),
      });
      const calls: Array<[string, Args]> = [
        ['add_transactions', blocked],
        ['adjust_transactions', await adjustment('unpair_refund')],
        ['adjust_transactions', await adjustment('pair_refund', { refund_id: one, refund_revision: 1 })],
      ];
      const asked = state.asked.length;
      for (const [name, args] of calls) expect((await refused(name, args) as Body).code).toBe('conflict');
      expect(state.asked).toHaveLength(asked);
      expect(await read()).toEqual(before);
    });

    it('leaves everything else as it is for an owner without a pair', async () => {
      await byHand('500.00', '2026-11-20');
      await byHand('500.00', '2026-12-05', 'in', 'Refund');
      const answer = await analyzed(BOTH, ['month']);
      expect(answer.total).toMatchObject({ outcome: '500.00', income: '500.00', count: 2 });
      expect((answer.groups as Body[]).map((group) => group.filter.report_period)).toEqual([undefined, undefined]);
      expect(answer.left_out).toEqual([]);
    });
  });
});
