import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { RegexExecutionError } from '../regex-executor';
import {
  BANK, TEMPLATE, TOOL, accounts, alert, close, compare, fetched, line, ofA, ok, open, refused, saved, sql, start,
  startRegex, state, stop, stopRegex,
} from './statement-test-support';
import {
  ADJUST, WHY, abroad, adjust, adjustArgs, change, corrected, correct, entriesOf, entryOf, everything, investigate, investigateArgs, link,
  lastEntry, linkItem, linked, removeStatement, row, type Body,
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

const newestId = async (): Promise<string> => (await fetched()).at(-1)!.id as string;

/** An alert of 120.00 THB and a bill of 125.00 THB at the same merchant. */
async function differing(amount = '120.00'): Promise<{ statementId: string; id: string }> {
  alert(amount);
  const id = await newestId();
  return { id, statementId: await ofA(line('125.00', 'Starbucks')) };
}

/** The arguments of `investigate` without an entry. */
const alone = async (id: string, more: Body = {}): Promise<Body> => ({
  action: 'investigate', transaction_id: id, expected_revision: (await row(id)).revision as number, idempotency_key: randomUUID(), ...WHY, ...more,
});

const reasonOf = async (args: Body): Promise<Body> => {
  const error = await refused(TOOL, args);
  expect(error.code).toBe('conflict');
  return error.details as Body;
};

const totals = async (): Promise<unknown> => (await ok('analyze_transactions', {})).total as unknown;

describe('opening an investigation', () => {
  it('opens one for an amount difference and changes nothing else of the row', async () => {
    const { statementId, id } = await differing();
    const before = await row(id);
    const figures = await totals();
    const answer = await investigate(statementId, id);
    const after = await row(id);
    expect(Object.keys(answer)).toEqual(['transaction_id', 'revision', 'investigation']);
    expect(Object.keys(answer.investigation)).toEqual([
      'investigation_id', 'revision', 'statement_id', 'entry_id', 'reason', 'evidence', 'message_id', 'opened_at', 'opened_by',
    ]);
    expect(answer).toMatchObject({ transaction_id: id, revision: (before.revision as number) + 1 });
    expect(after.investigation).toEqual(answer.investigation);
    expect(after.investigation).toMatchObject({
      revision: 1, statement_id: statementId, reason: WHY.reason, evidence: WHY.evidence, opened_by: 'agent',
      message_id: expect.any(String), entry_id: expect.any(String),
    });
    expect({ ...after, investigation: null, revision: before.revision, needs_review: before.needs_review, adjustment_history: [] })
      .toEqual({ ...before, adjustment_history: [] });
    expect(await totals()).toEqual(figures);
  });

  it('is still there after a restart', async () => {
    const { statementId, id } = await differing();
    const { investigation } = await investigate(statementId, id);
    await close();
    await open();
    const [item] = (await compare(statementId)).items as Body[];
    expect(item).toMatchObject({ result: 'amount_difference', reasons: ['amount_differs', 'under_investigation'], automatic_action: { action: null } });
    expect((await row(id)).investigation).toEqual(investigation);
  });

  it('opens one that no bill names at the word of the owner, and asks no source', async () => {
    alert('120.00');
    const id = await newestId();
    const args = await alone(id, { owner_confirmed: true });
    state.asked.length = 0;
    const answer = await ok(TOOL, args);
    expect(answer.investigation).toMatchObject({ statement_id: null, entry_id: null, opened_by: 'owner' });
    expect(state.asked).toEqual([]);
  });

  it('answers a repeat with the stored answer', async () => {
    const { statementId, id } = await differing();
    const args = await investigateArgs(statementId, id);
    const first = await ok(TOOL, args);
    expect(await ok(TOOL, args)).toEqual(first);
    expect(sql((db) => db.prepare('SELECT COUNT(*) FROM ledger_investigations').pluck().get())).toBe(1);
    expect(sql((db) => db.prepare("SELECT COUNT(*) FROM ledger_adjustments WHERE operation = 'investigate'").pluck().get())).toBe(1);
  });

  it.each([[false, 'agent'], [true, 'owner']])('keeps the opening in the history (owner_confirmed %s)', async (confirmed, actor) => {
    const { statementId, id } = await differing();
    const { investigation } = await investigate(statementId, id, { owner_confirmed: confirmed });
    expect(await lastEntry(id)).toMatchObject({
      operation: 'investigate', actor, reason: WHY.reason, evidence: WHY.evidence,
      old_values: { under_investigation: false },
      new_values: { under_investigation: true, investigation_id: investigation.investigation_id, entry_id: investigation.entry_id },
    });
  });
});

/** A case of a refusal: the arguments of the call, and the details that its answer has beside the reason. */
type Case = () => Promise<{ args: Body; details?: Body }>;

const differingCase = async (more: Body = {}): Promise<{ statementId: string; id: string; args: () => Promise<Body> }> => {
  const made = await differing();
  return { ...made, args: () => investigateArgs(made.statementId, made.id, more) };
};

const anotherRow = async (amount = '7.00'): Promise<string> => {
  alert(amount, { merchant: 'Else' });
  return newestId();
};

/** An entry of 125.00 THB at Starbucks and its row, with a change between. */
const withChange = (set: (id: string) => Promise<void> | void): Case => async () => {
  const made = await differing();
  await set(made.id);
  return { args: await investigateArgs(made.statementId, made.id) };
};

/** The bill of one entry and the alert of 120.00 THB beside it. */
const withEntry = (entry: Body, more: Parameters<typeof alert>[1] = {}): Case => async () => {
  alert('120.00', more);
  const id = await newestId();
  return { args: await investigateArgs(await ofA(entry), id) };
};

const REASONS: Record<string, Case> = {
  stale_comparison: async () => {
    const made = await differing();
    return { args: await investigateArgs(made.statementId, made.id, { comparison_token: 'old' }) };
  },
  blocked: async () => {
    const made = await differing();
    await saved([[state.cardA, [line('1.00', 'Other')]]], { statement_date: '2027-01-04' });
    return { args: await investigateArgs(made.statementId, made.id), details: { blocked_by: ['overlap'] } };
  },
  stale: async () => {
    const made = await differing();
    return { args: await investigateArgs(made.statementId, made.id, { expected_revision: 9 }), details: { current_revision: 1 } };
  },
  under_investigation: async () => {
    const made = await differingCase();
    const { investigation } = await investigate(made.statementId, made.id);
    return { args: await made.args(), details: { investigation_id: investigation.investigation_id } };
  },
  hidden: withChange((id) => change(id, 'hidden = 1')),
  marked_duplicate: async () => {
    const other = await anotherRow();
    const made = await differing();
    change(made.id, `duplicate_of = '${other}'`);
    return { args: await investigateArgs(made.statementId, made.id), details: { duplicate_of: other } };
  },
  not_posted: withEntry(line('125.00', 'Starbucks', { informational: true })),
  entry_linked: async () => {
    const other = await anotherRow('125.00');
    const made = await differing();
    const linkId = await link(made.statementId, other);
    return { args: await investigateArgs(made.statementId, made.id), details: { link_id: linkId } };
  },
  transaction_linked: async () => {
    alert('120.00');
    const id = await newestId();
    const statementId = await ofA(line('125.00', 'Starbucks'), line('120.00', 'Coffee'));
    const linkId = await link(statementId, id, 1);
    return { args: await investigateArgs(statementId, id), details: { link_id: linkId, statement_id: statementId } };
  },
  wrong_source: withChange(async (id) => {
    await ok('manage_accounts', { action: 'add_source', provider: 'line', source_id: 'c-other', base_currency: 'THB', owner_timezone: 'Asia/Bangkok' });
    change(id, "source = (SELECT id FROM ledger_sources WHERE source_id = 'c-other')");
  }),
  wrong_account: async () => {
    await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Savings', identifier: 'x9999' });
    return withEntry(line('125.00', 'Starbucks'), { account: 'x9999' })();
  },
  direction_differs: withEntry(line('125.00', 'Starbucks', { direction: 'credit' })),
  currency_differs: withEntry(abroad()),
  no_difference: withEntry(line('120.00', 'Starbucks')),
};

describe('a refused investigation', () => {
  it.each(Object.keys(REASONS).flatMap((reason) => [[reason, false], [reason, true]] as const))(
    'names %s first, also with owner_confirmed %s', async (reason, confirmed) => {
      const { args, details = {} } = await REASONS[reason]();
      const before = everything();
      const found = await reasonOf({ ...args, owner_confirmed: confirmed });
      expect(found).toEqual({ reason, ...details });
      expect(everything()).toEqual(before);
    });

  it('asks in the order of the list', async () => {
    const { statementId, id } = await differing();
    change(id, 'hidden = 1');
    const args = await investigateArgs(statementId, id, { expected_revision: 9 });
    expect((await reasonOf(args)).reason).toBe('stale');
    expect((await reasonOf({ ...args, expected_revision: 1 })).reason).toBe('hidden');
  });

  it('answers not_found for an unknown statement before the token and for an unknown id after blocked', async () => {
    const { statementId, id } = await differing();
    const args = await investigateArgs(statementId, id);
    expect((await refused(TOOL, { ...args, statement_id: 'none', comparison_token: 'old' })).code).toBe('not_found');
    expect((await refused(TOOL, { ...args, entry_id: 'none' })).code).toBe('not_found');
    expect((await refused(TOOL, { ...args, transaction_id: 'none' })).code).toBe('not_found');
    expect((await refused(TOOL, await alone(id, { transaction_id: 'none' }))).code).toBe('not_found');
  });

  it('needs the owner for a row that no bill has, and for another transaction of the entry', async () => {
    const other = await anotherRow();
    const { statementId, id } = await differing();
    expect(await reasonOf(await alone(id))).toEqual({ reason: 'needs_owner' });
    expect(await reasonOf(await investigateArgs(statementId, other))).toEqual({
      reason: 'needs_owner', result: 'amount_difference', reasons: ['amount_differs'], blocked_by: [],
    });
  });

  it('needs the owner while the message of the candidate cannot be read again', async () => {
    const { statementId, id } = await differing();
    const real = state.regex.exec.bind(state.regex);
    vi.spyOn(state.regex, 'exec').mockImplementation((pattern, flags, subject) => (subject.includes('Starbucks')
      ? Promise.reject(new RegexExecutionError('timeout', 'ledger', 'pay', 'slow')) : real(pattern, flags, subject)));
    state.templates.upsert(BANK, { ...TEMPLATE, name: 'other' });
    expect(await reasonOf(await investigateArgs(statementId, id))).toMatchObject({ reason: 'needs_owner', blocked_by: ['failed_read'] });
  });

  it.each([
    ['comparison_token', { comparison_token: undefined }],
    ['entry_id', { entry_id: undefined, comparison_token: undefined }],
    ['statement_id', { statement_id: undefined, entry_id: undefined }],
    ['expected_revision', { expected_revision: 0 }],
    ['reason', { reason: ' ' }],
    ['reason', { reason: 'paid by 4111 1111 1111 1111' }],
    ['evidence', { evidence: 'x'.repeat(501) }],
    ['owner_confirmed', { owner_confirmed: 'yes' }],
  ])('refuses the argument %s before any fetch', async (field, more) => {
    const { statementId, id } = await differing();
    const args = await investigateArgs(statementId, id, more);
    state.asked.length = 0;
    const error = await refused(TOOL, args);
    expect(error).toMatchObject({ code: 'invalid_argument', details: { field } });
    expect(JSON.stringify(error)).not.toContain('4111');
    expect(state.asked).toEqual([]);
  });
});

/** A statement of 125.00, 121.00 and an informational entry, a row of 120.00 investigated with the first, and another row. */
async function investigated(): Promise<{ statementId: string; id: string; other: string; held: string; entries: string[] }> {
  const other = await anotherRow();
  alert('120.00');
  const id = await newestId();
  const statementId = await ofA(line('125.00', 'Starbucks'), line('121.00', 'Starbucks'), line('99.00', 'Note', { informational: true }));
  const { investigation } = await investigate(statementId, id, { owner_confirmed: true });
  const entries = (await entriesOf(statementId)).items.map((item) => item.entry.entry_id as string);
  return { statementId, id, other, held: investigation.investigation_id as string, entries };
}

type Investigated = Awaited<ReturnType<typeof investigated>>;

const linkArgs = async ({ statementId }: { statementId: string }, entry: string, id: string, confirmed: boolean): Promise<Body> => ({
  action: 'link', statement_id: statementId, comparison_token: (await entriesOf(statementId)).token, idempotency_key: randomUUID(),
  links: [{ entry_id: entry, transaction_id: id, owner_confirmed: confirmed, ...(confirmed ? { reason: 'mine' } : {}) }],
});

const PAIRS: Array<[string, (made: Investigated) => [number, string]]> = [
  ['the row with its entry', (made) => [0, made.id]],
  ['the row with another entry', (made) => [1, made.id]],
  ['the entry with another row', (made) => [0, made.other]],
  ['an informational entry with the row', (made) => [2, made.id]],
];

/** An investigation without an entry of a linked row. */
async function investigatedLink(): Promise<{ id: string; linkId: string; statementId: string; held: string }> {
  const made = await linked(abroad());
  const answer = await ok(TOOL, await alone(made.id, { owner_confirmed: true }));
  return { ...made, held: (answer.investigation as Body).investigation_id as string };
}

/** Moves the link of a review to an entry. */
const move = (found: Body, entryId: string): Body => ({
  action: 'activate', statement_id: found.statement_id, confirm_token: found.confirm_token, expected_revision: found.current_revision,
  reason: 'corrected', idempotency_key: randomUUID(), decisions: [{ link_id: linkItem(found).link_id as string, entry_id: entryId }],
});

const newestEntry = (): string => sql((db) => db.prepare('SELECT id FROM ledger_statement_entries ORDER BY rowid DESC LIMIT 1').pluck().get()) as string;

/** Calls that must be refused, and change nothing. */
async function refusedUntouched(tool: string, args: Body): Promise<Body> {
  const before = everything();
  const error = await refused(tool, args);
  expect(error.code).toBe('conflict');
  expect(everything()).toEqual(before);
  return error.details as Body;
}

describe('leaves the pair alone', () => {
  it.each(PAIRS.flatMap(([name, pair]) => [[name, false, pair], [name, true, pair]] as const))(
    'refuses to link %s (owner_confirmed %s)', async (_name, confirmed, pair) => {
      const made = await investigated();
      const [place, id] = pair(made);
      const details = await refusedUntouched(TOOL, await linkArgs(made, made.entries[place], id, confirmed));
      expect(details.refused).toEqual([{
        field: 'links[0]', entry_id: made.entries[place], transaction_id: id, reason: 'under_investigation', investigation_id: made.held,
      }]);
    });

  it.each([['the entry', 0], ['another entry that names the row', 1]])('refuses to add %s', async (_name, place) => {
    const made = await investigated();
    const details = await refusedUntouched('add_transactions', {
      statement_id: made.statementId, comparison_token: (await entriesOf(made.statementId)).token,
      entries: [{ entry_id: made.entries[place] }], idempotency_key: randomUUID(),
    });
    expect(details.refused).toEqual([{
      field: 'entries[0]', entry_id: made.entries[place], reason: 'under_investigation', investigation_id: made.held,
    }]);
  });

  it.each([[false, false], [true, false], [true, true]])(
    'refuses a settlement (owner_confirmed %s, adopt_original %s)', async (confirmed, adopts) => {
      const { id, linkId, held } = await investigatedLink();
      for (const link_id of [linkId, 'not-this-link']) {
        const details = await refusedUntouched(ADJUST, adjustArgs(entryOf(id, 'set_settlement', (await row(id)).revision as number, {
          link_id, owner_confirmed: confirmed, ...(adopts ? { adopt_original: true } : {}),
        })));
        expect(details).toEqual({ under_investigation: [{ field: 'adjustments[0]', transaction_id: id, investigation_id: held }] });
      }
    });

  it('refuses to move the link of the row', async () => {
    const { id, statementId, held } = await investigatedLink();
    const found = await corrected(statementId, line('3496.00', 'Starbucks', { original_amount: '100.00', original_currency: 'USD' }));
    const entry = newestEntry();
    const details = await refusedUntouched(TOOL, move(found, entry));
    expect(details.refused).toEqual([expect.objectContaining({ reason: 'under_investigation', investigation_id: held, transaction_id: id })]);
  });

  it('refuses to move another payment to the entry under investigation', async () => {
    alert('120.00');
    const id = await newestId();
    alert('50.00', { merchant: 'Tea' });
    const other = await newestId();
    const statementId = await ofA(line('125.00', 'Starbucks'), line('50.00', 'Tea'));
    await link(statementId, other, 1);
    const { investigation } = await investigate(statementId, id);
    const found = await corrected(statementId, line('125.00', 'Starbucks'));
    const details = await refusedUntouched(TOOL, move(found, newestEntry()));
    expect(details.refused).toEqual([expect.objectContaining({
      reason: 'under_investigation', investigation_id: investigation.investigation_id, transaction_id: other,
    })]);
  });
});

describe("leaves the owner's steps", () => {
  const held = async (id: string): Promise<unknown> => ((await row(id)).investigation as Body | null)?.investigation_id;

  it('stores each and keeps the investigation open', async () => {
    const { id, statementId, linkId, held: investigation } = await investigatedLink();
    const other = await anotherRow();
    const steps: Array<() => Promise<unknown>> = [
      () => adjust(id, 'set_settlement', { link_id: linkId }).catch(() => undefined),
      async () => ok(TOOL, {
        action: 'unlink', statement_id: statementId, comparison_token: (await entriesOf(statementId)).token, link_id: linkId,
        reason: 'not this one', idempotency_key: randomUUID(), expected_revision: 1,
      }),
      () => correct(id, { amount: '99.00' }),
      () => adjust(id, 'revert'),
      () => adjust(id, 'hide'),
      () => adjust(id, 'restore'),
      () => ok('classify_transactions', { answers: [{ transaction_id: id, category: 'internal transfer' }] }),
      () => ok('classify_transactions', { comments: [{ transaction_id: id, text: 'kept' }] }),
      async () => ok('classify_transactions', { duplicates: [{ transaction_id: id, duplicate_of: other }] }),
      () => removeStatement(statementId),
    ];
    for (const step of steps) {
      await step();
      expect(await held(id)).toBe(investigation);
    }
  });

  it('drops a link and unsets a settlement', async () => {
    const made = await linked(abroad());
    await adjust(made.id, 'set_settlement', { link_id: made.linkId });
    const answer = await ok(TOOL, await alone(made.id, { owner_confirmed: true }));
    const investigation = (answer.investigation as Body).investigation_id as string;
    await adjust(made.id, 'unset_settlement');
    expect(await held(made.id)).toBe(investigation);
    const found = await corrected(made.statementId, line('1.00', 'Other'));
    await ok(TOOL, {
      action: 'activate', statement_id: found.statement_id, confirm_token: found.confirm_token, expected_revision: found.current_revision,
      reason: 'corrected', idempotency_key: randomUUID(), decisions: [{ link_id: made.linkId, drop: true }],
    });
    expect(await held(made.id)).toBe(investigation);
  });
});
