import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { RegexExecutionError } from '../regex-executor';
import {
  BANK, TEMPLATE, TOOL, accounts, alert, close, compare, fetched, line, ofA, ok, open, refused, saved, sql, start,
  startRegex, state, stop, stopRegex,
} from './statement-test-support';
import {
  ADJUST, WHY, abroad, adjust, adjustArgs, change, corrected, correct, entriesOf, entryOf, everything, investigate, investigateArgs, link,
  lastEntry, linkItem, linked, original, purchase, removeStatement, resolve, resolveArgs, row, type Body,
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

type Step = (id: string) => Promise<unknown>;

const nothing: Step = async () => undefined;
const hide: Step = (id) => adjust(id, 'hide');
const corrects = (amount: string): Step => (id) => correct(id, { amount });

async function mark(id: string, of?: string): Promise<void> {
  const other = of ?? await anotherRow();
  await ok('classify_transactions', { duplicates: [{ transaction_id: id, duplicate_of: other }] });
}

/** A row of 120.00 THB under investigation, with the entry of 125.00 THB or without an entry. */
async function held(withEntry = true): Promise<{ statementId: string; id: string }> {
  const made = await differing();
  if (withEntry) await investigate(made.statementId, made.id);
  else await ok(TOOL, await alone(made.id, { owner_confirmed: true }));
  return made;
}

const investigationOf = async (id: string): Promise<Body | null> => (await row(id)).investigation as Body | null;

const OUTCOMES: Array<[name: string, outcome: string, step: Step, withEntry: boolean, missing: string | null]> = [
  ['nothing corrected', 'corrected', nothing, true, 'correction'],
  ['a third amount', 'corrected', corrects('121.00'), true, 'amount'],
  ['the amount of the entry', 'corrected', corrects('125.00'), true, null],
  ['nothing corrected', 'corrected', nothing, false, 'correction'],
  ['any amount', 'corrected', corrects('121.00'), false, null],
  ['a row in sight', 'hidden', nothing, true, 'hidden'],
  ['a hidden row', 'hidden', hide, true, null],
  ['a hidden row', 'hidden', hide, false, null],
  ['no mark', 'duplicate', nothing, true, 'duplicate_mark'],
  ['a marked row', 'duplicate', mark, true, null],
  ['a marked row', 'duplicate', mark, false, null],
  ['an unlinked entry', 'different_payments', nothing, true, null],
  ['no entry', 'different_payments', nothing, false, 'entry'],
  ['amounts that differ', 'confirmed', nothing, true, 'amount'],
  ['the corrected amount', 'confirmed', corrects('125.00'), true, null],
  ['nothing to compare', 'confirmed', nothing, false, null],
  ['a hidden row', 'confirmed', hide, true, 'restore'],
  ['a marked row', 'confirmed', mark, false, 'unmark'],
];

describe('resolving an investigation', () => {
  it.each(OUTCOMES)('judges %s for %s (with an entry: %#)', async (_name, outcome, step, withEntry, missing) => {
    const { id } = await held(withEntry);
    await step(id);
    const before = await row(id);
    const args = resolveArgs(before.investigation as Body, outcome);
    state.asked.length = 0;
    if (missing === null) {
      const answer = await ok(TOOL, args);
      expect(state.asked).toEqual([]);
      expect(Object.keys(answer)).toEqual([
        'transaction_id', 'revision', 'investigation_id', 'investigation_revision', 'outcome', 'resolved_at', 'statement_id', 'entry_id',
      ]);
      expect(answer).toMatchObject({ transaction_id: id, revision: (before.revision as number) + 1, investigation_revision: 2, outcome });
      const after = await row(id);
      expect([after.investigation, after.amount, after.hidden]).toEqual([null, before.amount, before.hidden]);
    } else {
      const details = await refusedUntouched(TOOL, args);
      expect(details).toEqual({
        reason: 'not_resolved', outcome, missing, shown: { amount: before.amount, currency: 'THB' },
        ...(withEntry ? { entry: { amount: '125.00', currency: 'THB' } } : {}),
      });
      expect(state.asked).toEqual([]);
    }
  });

  it('keeps the history', async () => {
    const { id } = await held();
    await hide(id);
    await resolve(id, 'hidden');
    expect(await lastEntry(id)).toMatchObject({
      operation: 'resolve', actor: 'owner', reason: 'Settled with the owner.', evidence: 'The owner said so.',
      old_values: { under_investigation: true }, new_values: { under_investigation: false, outcome: 'hidden' },
    });
  });

  it('refuses a stale revision, a second outcome and an unknown id', async () => {
    const { id } = await held(false);
    const investigation = (await investigationOf(id))!;
    expect(await refusedUntouched(TOOL, resolveArgs(investigation, 'confirmed', { expected_revision: 2 })))
      .toEqual({ reason: 'stale', current_revision: 1 });
    expect((await refused(TOOL, resolveArgs({ ...investigation, investigation_id: 'none' }, 'confirmed'))).code).toBe('not_found');
    await resolve(id, 'confirmed');
    expect(await refusedUntouched(TOOL, resolveArgs(investigation, 'hidden')))
      .toEqual({ reason: 'already_resolved', outcome: 'confirmed', current_revision: 2 });
  });

  it('answers a repeat after the reopening with the stored answer and leaves it open', async () => {
    const { id } = await held();
    await hide(id);
    const args = resolveArgs((await investigationOf(id))!, 'hidden');
    const first = await ok(TOOL, args);
    await adjust(id, 'restore');
    expect(await ok(TOOL, args)).toEqual(first);
    expect(await investigationOf(id)).not.toBeNull();
  });

  it('keeps different payments apart', async () => {
    const { statementId, id } = await held();
    await resolve(id, 'different_payments');
    const [item] = (await compare(statementId)).items as Body[];
    expect(item.reasons).toContain('pairing_rejected');
  });

  it('leaves a pair that was rejected before as it is', async () => {
    const { statementId, id } = await differing();
    await investigate(statementId, id);
    sql((db) => db.prepare(`
      INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at)
      SELECT owner, entry, transaction_id, 'rejected', 1, 1 FROM ledger_investigations
    `).run());
    const matches = (): unknown => sql((db) => db.prepare('SELECT * FROM ledger_statement_matches').all());
    const before = matches();
    await resolve(id, 'different_payments');
    expect(matches()).toEqual(before);
  });

  it('wants the link taken back before different payments', async () => {
    const made = await investigatedLink();
    expect(await refusedUntouched(TOOL, resolveArgs((await investigationOf(made.id))!, 'different_payments')))
      .toMatchObject({ missing: 'entry' });
    const entry = (await entriesOf(made.statementId)).items[0].entry.entry_id as string;
    sql((db) => db.prepare('UPDATE ledger_investigations SET entry = ?').run(entry));
    expect(await refusedUntouched(TOOL, resolveArgs((await investigationOf(made.id))!, 'different_payments')))
      .toMatchObject({ missing: 'unlink' });
  });

  it('resolves a difference that the message itself took back', async () => {
    const { id } = await held();
    change(id, 'amount = 12500');
    await resolve(id, 'confirmed');
    expect(await investigationOf(id)).toBeNull();
  });

  it('judges a purchase abroad by its original', async () => {
    const id = await purchase('90.00');
    const statementId = await ofA(abroad());
    await investigate(statementId, id, { owner_confirmed: true });
    expect(await refusedUntouched(TOOL, resolveArgs((await investigationOf(id))!, 'confirmed')))
      .toMatchObject({ missing: 'amount', shown: { amount: '90.00', currency: 'USD' }, entry: { amount: '100.00', currency: 'USD' } });
    await correct(id, { amount: '100.00' });
    await resolve(id, 'corrected');
    expect(await investigationOf(id)).toBeNull();
  });

  it('judges an entry of a superseded version as none', async () => {
    const { statementId, id } = await held();
    const old = (await investigationOf(id))!.entry_id as string;
    const found = await corrected(statementId, line('126.00', 'Starbucks'));
    await ok(TOOL, {
      action: 'activate', statement_id: found.statement_id, confirm_token: found.confirm_token, expected_revision: found.current_revision,
      reason: 'corrected', idempotency_key: randomUUID(),
    });
    sql((db) => db.prepare('UPDATE ledger_investigations SET entry = ?').run(old));
    expect(await refusedUntouched(TOOL, resolveArgs((await investigationOf(id))!, 'different_payments')))
      .toMatchObject({ missing: 'entry' });
    await resolve(id, 'confirmed');
  });

  it.each([
    ['investigation_id', { investigation_id: undefined }],
    ['expected_revision', { expected_revision: 0 }],
    ['outcome', { outcome: 'ignored' }],
    ['reason', { reason: 'card 4111 1111 1111 1111' }],
    ['evidence', { evidence: '' }],
    ['statement_id', { statement_id: 'x' }],
  ])('refuses the argument %s', async (field, more) => {
    const error = await refused(TOOL, resolveArgs({ investigation_id: 'i', revision: 1 }, 'confirmed', more));
    expect(error).toMatchObject({ code: 'invalid_argument', details: { field } });
    expect(JSON.stringify(error)).not.toContain('4111');
  });
});

/** A row under investigation that was resolved with this outcome after `step`; its id and that of the investigation. */
async function resolved(outcome: string, step: Step, withEntry = true): Promise<{ statementId: string; id: string; first: string }> {
  const made = await held(withEntry);
  const first = (await investigationOf(made.id))!.investigation_id as string;
  await step(made.id);
  await resolve(made.id, outcome);
  return { ...made, first };
}

const REOPENED: Array<[name: string, outcome: string, before: Step, withEntry: boolean, after: Step, opens: boolean]> = [
  ['a restore', 'hidden', hide, true, (id) => adjust(id, 'restore'), true],
  ['a mark taken off', 'duplicate', mark, true, (id) => ok('classify_transactions', { duplicates: [{ transaction_id: id, duplicate_of: null }] }), true],
  ['a revert', 'corrected', corrects('125.00'), true, (id) => adjust(id, 'revert'), true],
  ['another amount', 'corrected', corrects('125.00'), true, corrects('126.00'), true],
  ['the kept amount', 'corrected', corrects('125.00'), true, (id) => correct(id, { amount: '125.00', date: '2026-12-09' }), false],
  ['another day', 'confirmed', nothing, false, (id) => correct(id, { date: '2026-12-09' }), false],
  ['another amount', 'confirmed', nothing, false, corrects('126.00'), true],
  ['the end of a correction of the day', 'corrected', (id) => correct(id, { date: '2026-12-09' }), false, (id) => adjust(id, 'revert'), true],
];

describe('opening an investigation again', () => {
  it.each(REOPENED)('judges %s after %s', async (_name, outcome, before, withEntry, after, opens) => {
    const { id, first } = await resolved(outcome, before, withEntry);
    await after(id);
    const found = await investigationOf(id);
    expect(found && { investigation_id: found.investigation_id, revision: found.revision, reason: found.reason })
      .toEqual(opens ? { investigation_id: first, revision: 3, reason: WHY.reason } : null);
  });

  it('answers the revision after the reopening, and no field when nothing is opened', async () => {
    const { id, first } = await resolved('hidden', hide);
    const answer = await adjust(id, 'restore');
    expect(answer).toMatchObject({ revision: (await row(id)).revision, investigation: { investigation_id: first, revision: 3 } });
    expect(await adjust(id, 'hide')).not.toHaveProperty('investigation');
  });

  it('has each step in the history, in order', async () => {
    const { id } = await resolved('hidden', hide);
    await adjust(id, 'restore');
    const history = (await row(id)).adjustment_history as Body[];
    expect(history.map(({ operation }) => operation as string)).toEqual(['investigate', 'hide', 'resolve', 'restore', 'reopen_investigation']);
    expect(history.at(-1)).toMatchObject({
      actor: 'owner', reason: 'Restored.',
      old_values: { under_investigation: false, outcome: 'hidden' }, new_values: { under_investigation: true },
    });
  });

  it('judges only the latest of two outcomes', async () => {
    const { id } = await resolved('confirmed', nothing, false);
    await ok(TOOL, await alone(id, { owner_confirmed: true }));
    const second = (await investigationOf(id))!.investigation_id as string;
    await resolve(id, 'confirmed');
    await correct(id, { amount: '126.00' });
    expect((await investigationOf(id))!.investigation_id).toBe(second);
  });

  it('opens none while another one is open', async () => {
    const { id } = await resolved('hidden', hide);
    change(id, 'hidden = 0');
    await ok(TOOL, await alone(id, { owner_confirmed: true }));
    const second = await investigationOf(id);
    await adjust(id, 'hide');
    await adjust(id, 'restore');
    expect((await investigationOf(id))!.investigation_id).toBe(second!.investigation_id);
  });

  it.each([
    ['is linked to another payment', '125.00', async (statementId: string, other: string) => { await link(statementId, other); }],
    ['is in another investigation', '124.00', async (statementId: string, other: string) => {
      await investigate(statementId, other, { owner_confirmed: true });
    }],
  ])('opens without the entry that %s', async (_name, amount, take) => {
    const { statementId, id } = await resolved('hidden', hide);
    const other = await anotherRow(amount);
    await take(statementId, other);
    await adjust(id, 'restore');
    expect(await investigationOf(id)).toMatchObject({ statement_id: null, entry_id: null });
  });

  it('opens only what lost its mark', async () => {
    const kept = await anotherRow('1.00');
    const { id } = await resolved('duplicate', mark);
    alert('3.00', { merchant: 'Third' });
    const third = await newestId();
    await ok(TOOL, await alone(third, { owner_confirmed: true }));
    await mark(third, kept);
    await resolve(third, 'duplicate');
    await ok('classify_transactions', { duplicates: [{ transaction_id: id, duplicate_of: null }] });
    expect(await investigationOf(id)).not.toBeNull();
    expect(await investigationOf(third)).toBeNull();
  });
});

describe('the way of a changed message', () => {
  const offered = async (statementId: string): Promise<unknown> => (await entriesOf(statementId)).items[0].automatic_action.action;

  it('goes from the offer to a new link', async () => {
    const made = await linked(line('125.00', 'Starbucks'), await anotherRow('125.00'));
    change(made.id, 'amount = 13000');
    await investigate(made.statementId, made.id);
    await ok(TOOL, {
      action: 'unlink', statement_id: made.statementId, comparison_token: (await entriesOf(made.statementId)).token, link_id: made.linkId,
      expected_revision: 1, reason: 'first', idempotency_key: randomUUID(),
    });
    await correct(made.id, { amount: '125.00' });
    await resolve(made.id, 'corrected');
    await link(made.statementId, made.id);
  });

  it('ends the offer with an acceptance', async () => {
    const id = await anotherRow('120.00');
    await correct(id, { amount: '125.00' });
    const made = await linked(line('125.00', 'Starbucks'), id);
    change(id, 'amount = 13000');
    expect(await offered(made.statementId)).toBe('investigate');
    await adjust(id, 'accept_evidence');
    expect(await offered(made.statementId)).not.toBe('investigate');
  });
});

/** Puts a reviewed version in force that keeps no link to decide, by the owner or by itself. */
const activates = (found: Body, more: Body = {}): Promise<unknown> => ok(TOOL, {
  action: 'activate', statement_id: found.statement_id, confirm_token: found.confirm_token, expected_revision: found.current_revision,
  reason: 'The bank sent a corrected bill.', idempotency_key: randomUUID(), ...more,
});

const billAnew = (billed: string): Body => line(billed, 'Starbucks', original('100.00'));

/** Each way a bill changes under an investigated entry: whether the investigation keeps an entry. */
const CHANGES: Array<[name: string, entry: Body, change: (statementId: string) => Promise<unknown>, keeps: boolean]> = [
  ['a bill that keeps the entry', line('125.00', 'Starbucks'),
    async (id) => activates(await corrected(id, line('125.00', 'Starbucks'), line('1.00', 'Other'))), true],
  ['a bill without the entry', line('125.00', 'Starbucks'), async (id) => activates(await corrected(id, line('1.00', 'Other'))), false],
  ['an automatic activation that bills it anew', billAnew('3495.00'),
    async (id) => activates(await corrected(id, billAnew('3500.00')), { automatic: true, order_basis: 'owner' }), true],
  ['the deletion of the statement', line('125.00', 'Starbucks'), (id) => removeStatement(id), false],
];

describe('an investigation over a replacement and a deletion', () => {
  /** A row under investigation with the entry of a bill. */
  async function about(entry: Body): Promise<{ statementId: string; id: string; entry: string }> {
    const id = await purchase('90.00', entry.original_currency === 'USD' ? {} : { currency: 'THB' });
    const statementId = await ofA(entry);
    await investigate(statementId, id, { owner_confirmed: true });
    return { statementId, id, entry: (await investigationOf(id))!.entry_id as string };
  }

  const history = async (id: string): Promise<unknown> => {
    const { revision, adjustment_history: entries } = await row(id);
    return [revision, entries];
  };

  it.each(CHANGES)('stays on the row over %s', async (_name, entry, over, keeps) => {
    const made = await about(entry);
    const before = await history(made.id);
    await over(made.statementId);
    const found = (await investigationOf(made.id))!;
    expect(found.revision).toBe(2);
    expect(await history(made.id)).toEqual(before);
    if (!keeps) {
      expect([found.statement_id, found.entry_id]).toEqual([null, null]);
      return resolve(made.id, 'confirmed');
    }
    expect(found.statement_id).toBe(made.statementId);
    expect(found.entry_id).not.toBe(made.entry);
    const [item] = (await compare(made.statementId)).items as Body[];
    expect(item.reasons).toContain('under_investigation');
  });

  it.each(CHANGES)('carries a resolved one over %s', async (_name, entry, over, keeps) => {
    const made = await about(entry);
    await adjust(made.id, 'hide');
    await resolve(made.id, 'hidden');
    await over(made.statementId);
    await adjust(made.id, 'restore');
    const found = (await investigationOf(made.id))!;
    expect(found.entry_id === null).toBe(!keeps);
    expect(found.entry_id).not.toBe(made.entry);
  });

  it('judges a corrected row against the kept entry of the new version', async () => {
    const { statementId, id } = await held();
    await activates(await corrected(statementId, line('125.00', 'Starbucks'), line('1.00', 'Other')));
    await correct(id, { amount: '125.00' });
    await resolve(id, 'corrected');
    expect(await investigationOf(id)).toBeNull();
  });

  it('keeps a link and the investigation of its row', async () => {
    const made = await investigatedLink();
    const found = await corrected(made.statementId, abroad(), line('1.00', 'Other'));
    await activates(found);
    expect(await investigationOf(made.id)).toMatchObject({ investigation_id: made.held });
    expect((await row(made.id)).statement_links).toHaveLength(1);
  });

  it('wants the entry for different payments after the deletion', async () => {
    const { statementId, id } = await held();
    await removeStatement(statementId);
    expect(await refusedUntouched(TOOL, resolveArgs((await investigationOf(id))!, 'different_payments')))
      .toMatchObject({ missing: 'entry' });
  });
});

describe('the guard, the keys and the logs', () => {
  it('asks no source with the writes off, and gives a stored key its answer', async () => {
    const other = await anotherRow();
    const { investigation: unbilled } = await ok(TOOL, await alone(other, { owner_confirmed: true }));
    await adjust(other, 'hide');
    const resolved = resolveArgs(unbilled as Body, 'hidden');
    const stored = await ok(TOOL, resolved);
    const { statementId, id } = await differing();
    const opened = await investigateArgs(statementId, id);
    const answer = await ok(TOOL, opened);
    const { token, items } = await entriesOf(statementId);
    const unsent: Array<[string, Body]> = [
      [TOOL, { ...opened, idempotency_key: randomUUID() }],
      [TOOL, resolveArgs(answer.investigation as Body, 'confirmed')],
      ['add_transactions', {
        statement_id: statementId, comparison_token: token, idempotency_key: randomUUID(),
        entries: [{ entry_id: items[0].entry.entry_id as string, owner_confirmed: true, reason: 'Another purchase.' }],
      }],
    ];
    await close();
    await open({ reconciliationWrites: false });
    state.asked.length = 0;
    for (const [tool, args] of unsent) {
      expect((await refused(tool, args)).details, JSON.stringify(args)).toMatchObject({ reason: 'writes_disabled' });
    }
    expect(await ok(TOOL, opened)).toEqual(answer);
    expect(await ok(TOOL, resolved)).toEqual(stored);
    expect(state.asked).toEqual([]);
  });

  it('gives a repeat of both actions the stored answer after the state changed, and conflicts for other arguments', async () => {
    const { statementId, id } = await differing();
    const opened = await investigateArgs(statementId, id);
    const answer = await ok(TOOL, opened);
    const resolved = resolveArgs(answer.investigation as Body, 'different_payments');
    const stored = await ok(TOOL, resolved);
    await adjust(id, 'hide');
    expect(await ok(TOOL, opened)).toEqual(answer);
    expect(await ok(TOOL, resolved)).toEqual(stored);
    for (const args of [opened, resolved]) {
      expect((await refused(TOOL, { ...args, reason: 'Another reason.' })).code).toBe('conflict');
    }
    expect(sql((db) => db.prepare(
      "SELECT operation FROM ledger_adjustments WHERE operation IN ('investigate', 'resolve') ORDER BY operation",
    ).pluck().all())).toEqual(['investigate', 'resolve']);
  });

  it('writes no merchant, amount, reason or evidence to the log, also of a refusal and a card number', async () => {
    const logged = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const words = { reason: 'Hidden motive.', evidence: 'Private slip.' };
    const { statementId, id } = await differing();
    const args = await investigateArgs(statementId, id, words);
    await refused(TOOL, { ...args, evidence: 'card 4111 1111 1111 1111' });
    await refused(TOOL, { ...args, comparison_token: 'old' });
    const { investigation } = await ok(TOOL, args);
    await refused(TOOL, resolveArgs(investigation as Body, 'corrected', words));
    await ok(TOOL, resolveArgs(investigation as Body, 'different_payments', words));
    expect(logged.mock.calls.map((call) => String(call[0])).join('')).not.toMatch(/motive|Private|4111|120\.00|12000|125\.00|12500|Starbucks/);
  });
});

describe('the list of what a report names', () => {
  it('has a hidden payment with an open investigation only with needs_review', async () => {
    const { statementId, id } = await differing();
    await investigate(statementId, id);
    await adjust(id, 'hide');
    const listed = async (filter: Body): Promise<unknown> => (await ok('list_transactions', { filter })).transactions;
    expect(await listed({ under_investigation: true })).toEqual([]);
    expect(await listed({ under_investigation: true, needs_review: true })).toMatchObject([{ id }]);
  });
});
