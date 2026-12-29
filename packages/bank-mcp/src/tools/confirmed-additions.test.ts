import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { RegexExecutionError } from '../regex-executor';
import {
  TOOL, accounts, alert, compare, fetched, line, ofA, ok, refused, saved, say, sql, start, startRegex, state, stop,
  stopRegex,
} from './statement-test-support';
import {
  activate, adjust, change, corrected, entriesOf, everything, investigate, link, removeStatement, row, type Body,
} from './settlement-test-support';

const ADD = 'add_transactions';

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

const paid = async (amount: string, merchant = 'Starbucks'): Promise<string> => {
  alert(amount, { merchant });
  return newestId();
};

/** An element of `entries` with the yes of the owner. */
const yes = (entry_id: string): Body => ({ entry_id, owner_confirmed: true, reason: 'Another purchase.' });

const entryId = async (statementId: string, place = 0): Promise<string> =>
  (await entriesOf(statementId)).items[place].entry.entry_id as string;

const addArgs = async (statementId: string, ...entries: Body[]): Promise<Body> => ({
  statement_id: statementId, comparison_token: (await entriesOf(statementId)).token, entries, idempotency_key: randomUUID(),
});

/** Adds the entry at a place with the yes; the row of the added payment. */
async function add(statementId: string, place = 0): Promise<Body> {
  const answer = await ok(ADD, await addArgs(statementId, yes(await entryId(statementId, place))));
  return (answer.transactions as Body[])[0];
}

/** The first refusal of a call, which must change nothing. */
async function refusal(args: Body): Promise<Body> {
  const before = everything();
  const error = await refused(ADD, args);
  expect(error.code).toBe('conflict');
  expect(everything()).toEqual(before);
  return ((error.details as Body).refused as Body[])[0];
}

const rows = (): number => sql((db) => db.prepare('SELECT COUNT(*) FROM ledger_transactions').pluck().get()) as number;

const duplicatesOf = async (id: string): Promise<unknown> => (await row(id)).possible_duplicates;

/** An entry of 120.00 THB with two alerts of 120.00 THB at Starbucks, so that it is ambiguous. */
async function ambiguous(): Promise<{ statementId: string; one: string; two: string }> {
  const one = await paid('120.00');
  const two = await paid('120.00');
  return { one, two, statementId: await ofA(line('120.00', 'Starbucks')) };
}

function failRead(subjectHas: string): void {
  const real = state.regex.exec.bind(state.regex);
  vi.spyOn(state.regex, 'exec').mockImplementation((pattern, flags, subject) => (subject.includes(subjectHas)
    ? Promise.reject(new RegexExecutionError('timeout', 'ledger', 'pay', 'slow')) : real(pattern, flags, subject)));
}

describe('a confirmed addition', () => {
  it('adds an entry with only other payments, once', async () => {
    const { statementId } = await ambiguous();
    const args = await addArgs(statementId, yes(await entryId(statementId)));
    expect(await refusal({ ...args, entries: [{ entry_id: await entryId(statementId) }] }))
      .toMatchObject({ reason: 'not_addable', result: 'ambiguous' });
    const count = rows();
    const added = ((await ok(ADD, args)).transactions as Body[])[0];
    expect(rows()).toBe(count + 1);
    expect((await row(added.id as string))).toMatchObject({ revision: 2, origin: 'statement' });
    expect((await row(added.id as string)).adjustment_history).toEqual([expect.objectContaining({
      operation: 'add_confirmed', actor: 'owner', reason: 'Another purchase.', old_values: { linked: false }, new_values: { linked: true },
    })]);
    const again = await ok(ADD, await addArgs(statementId, yes(await entryId(statementId))));
    expect((again.transactions as Body[]).map((one) => one.id as string)).toEqual([added.id]);
    expect(rows()).toBe(count + 1);
  });

  it('adds a plain allowed add too', async () => {
    const statementId = await ofA(line('300.00', 'Missing'));
    expect(await add(statementId)).toMatchObject({ revision: 2 });
  });

  it('adds after the outcome different payments', async () => {
    const id = await paid('120.00');
    const statementId = await ofA(line('125.00', 'Starbucks'));
    const { investigation } = await investigate(statementId, id);
    await ok(TOOL, {
      action: 'resolve', investigation_id: investigation.investigation_id, expected_revision: 1, outcome: 'different_payments',
      reason: 'two', evidence: 'owner', idempotency_key: randomUUID(),
    });
    const added = await add(statementId);
    expect(added.id).not.toBe(id);
    expect((await row(added.id as string)).statement_links).toHaveLength(1);
  });

  const GAPS: Array<[string, () => Promise<string>]> = [
    ['outside_period', () => ofA(line('400.00', 'Old', { transaction_date: '2026-12-01', posting_date: '2026-12-02' }))],
    ['unparsed_message', async () => {
      say('ใช้จ่าย 300.00 บาท');
      return ofA(line('300.00', 'Missing'));
    }],
    ['failed_read', async () => {
      const statementId = await ofA(line('300.00', 'Missing'));
      failRead('Slow');
      alert('1.00', { merchant: 'Slow' });
      return statementId;
    }],
  ];

  it.each(GAPS)('passes %s with the yes only', async (code, make) => {
    const statementId = await make();
    const args = await addArgs(statementId, { entry_id: await entryId(statementId) });
    expect(await refusal(args)).toMatchObject({ reason: 'not_addable', blocked_by: [code] });
    await add(statementId);
  });

  it('passes a message that waits to be read again', async () => {
    say('nothing that a template reads');
    const statementId = await ofA(line('300.00', 'Missing'));
    const entry = await entryId(statementId);
    // A refresh would read it, so it is left as a refresh that stops early leaves it.
    sql((db) => db.prepare('UPDATE ledger_messages SET reread_due = 1').run());
    vi.spyOn(state.refresher, 'refresh').mockResolvedValue(undefined as never);
    const { token } = state.store.bankStatements.comparison.compare('u-alice', statementId);
    const call = (element: Body): Body => ({
      statement_id: statementId, comparison_token: token, entries: [element], idempotency_key: randomUUID(),
    });
    expect((await refusal(call({ entry_id: entry }))).blocked_by).toEqual(['deferred_read']);
    await ok(ADD, call(yes(entry)));
  });

  /** Refuses with the yes for a gap of the statement, the source or the card; `before` sets it up after the statement is read. */
  async function nobodyPasses(code: string, statementId: string): Promise<void> {
    const args = await addArgs(statementId, yes(await entryId(statementId)));
    const found = await refusal(args);
    expect(found).toMatchObject({ reason: 'not_addable' });
    expect(found.blocked_by).toContain(code);
  }

  it('does not pass an entry without any day, whose statement is a draft', async () => {
    const undated = line('300.00', 'Missing', { transaction_date: undefined, posting_date: undefined });
    await nobodyPasses('draft', await ofA(undated));
  });

  it('does not pass a draft', async () => {
    const statementId = await saved([[state.cardA, [line('300.00', 'Missing')]]], { closing_balance: '999.00' });
    await nobodyPasses('draft', statementId);
  });

  it('does not pass an overlap', async () => {
    const statementId = await ofA(line('300.00', 'Missing'));
    await saved([[state.cardA, [line('1.00', 'Other')]]], { statement_date: '2027-01-04' });
    await nobodyPasses('overlap', statementId);
  });

  it('does not pass a failed fetch', async () => {
    const statementId = await ofA(line('300.00', 'Missing'));
    state.lineDown = true;
    await nobodyPasses('refresh_failed', statementId);
  });

  it('does not pass a card without an identifier', async () => {
    const statementId = await saved([[state.cardB, [line('300.00', 'Missing')]]]);
    await accounts({ action: 'update_card', card_id: state.cardB, identifier: null });
    await nobodyPasses('card_unidentified', statementId);
  });

  it.each([
    ['not_caught_up', "UPDATE ledger_sources SET last_caught_up_at = 1"],
    ['unread_messages', 'UPDATE ledger_sources SET unread_since = 0'],
  ])('does not pass %s', async (code, set) => {
    const statementId = await ofA(line('300.00', 'Missing'));
    const entry = await entryId(statementId);
    sql((db) => db.prepare(set).run());
    vi.spyOn(state.refresher, 'refresh').mockResolvedValue(undefined as never);
    const { token } = state.store.bankStatements.comparison.compare('u-alice', statementId);
    const found = await refusal({
      statement_id: statementId, comparison_token: token, entries: [yes(entry)], idempotency_key: randomUUID(),
    });
    expect(found.blocked_by).toContain(code);
  });

  it('does not take an informational or a linked entry', async () => {
    const informational = await ofA(line('300.00', 'Note', { informational: true }));
    expect(await refusal(await addArgs(informational, yes(await entryId(informational))))).toMatchObject({ reason: 'not_addable' });
    const id = await paid('50.00', 'Tea');
    const statementId = await saved([[state.cardA, [line('50.00', 'Tea')]]], { statement_date: '2027-01-04' });
    await ok(TOOL, {
      action: 'confirm_overlap', statement_id: statementId, comparison_token: (await compare(statementId)).comparison_token,
      overlap_ids: [informational], reason: 'two bills', idempotency_key: randomUUID(),
    });
    await link(statementId, id);
    expect(await refusal(await addArgs(statementId, yes(await entryId(statementId))))).toMatchObject({ reason: 'entry_linked' });
  });

  it('adds two entries that share a candidate', async () => {
    const id = await paid('120.00');
    const statementId = await ofA(line('120.00', 'Starbucks'), line('120.00', 'Starbucks'));
    const answer = await ok(ADD, await addArgs(statementId, yes(await entryId(statementId, 0)), yes(await entryId(statementId, 1))));
    const [first, second] = (answer.transactions as Body[]).map((one) => one.id as string);
    expect(await duplicatesOf(id)).toEqual([]);
    expect(await duplicatesOf(first)).toEqual([]);
    expect(await duplicatesOf(second)).toEqual([]);
  });
});

describe('the candidates of a confirmed addition', () => {
  it('names no possible double, also after the statement is deleted, and names a later alert', async () => {
    const { statementId, one } = await ambiguous();
    const added = (await add(statementId)).id as string;
    const quiet = async (): Promise<void> => {
      expect(await duplicatesOf(one)).toEqual([]);
      expect(await duplicatesOf(added)).toEqual([]);
    };
    await quiet();
    await removeStatement(statementId);
    await quiet();
    const later = await paid('120.00');
    expect(await duplicatesOf(later)).toEqual([added]);
  });

  it('remembers every one beyond the ten that are shown', async () => {
    for (let index = 0; index < 12; index += 1) alert('120.00', { after: ` ${index}` });
    const statementId = await ofA(line('120.00', 'Starbucks'));
    await add(statementId);
    expect(sql((db) => db.prepare('SELECT COUNT(*) FROM ledger_distinct_payments').pluck().get())).toBe(12);
  });

  it.each([
    ['a hidden one', (id: string) => adjust(id, 'hide')],
    ['one with another description', (id: string) => change(id, "merchant_code = 'Else'")],
  ])('passes %s', async (_name, spoil) => {
    const id = await paid('120.00');
    await spoil(id);
    await add(await ofA(line('120.00', 'Starbucks')));
  });
});

describe('an entry that was added before', () => {
  /** An added and unlinked payment of the first entry of a statement. */
  async function unlinkedAdded(...entries: Body[]): Promise<{ statementId: string; id: string; linkId: string }> {
    const statementId = await ofA(...entries);
    const id = (await add(statementId)).id as string;
    const linkId = ((await row(id)).statement_links as Body[])[0].link_id as string;
    await unlink(statementId, linkId);
    return { statementId, id, linkId };
  }

  async function unlink(statementId: string, linkId: string): Promise<void> {
    await ok(TOOL, {
      action: 'unlink', statement_id: statementId, comparison_token: (await entriesOf(statementId)).token, link_id: linkId,
      expected_revision: 1, reason: 'wrong', idempotency_key: randomUUID(),
    });
  }

  const addedBefore = async (statementId: string, id: string, place = 0): Promise<void> => {
    expect(await refusal(await addArgs(statementId, yes(await entryId(statementId, place)))))
      .toMatchObject({ reason: 'added_before', transaction_id: id });
  };

  it('refuses it while the payment counts, and takes it once it is hidden', async () => {
    const { statementId, id } = await unlinkedAdded(line('300.00', 'Missing'));
    await addedBefore(statementId, id);
    await adjust(id, 'hide');
    await add(statementId);
  });

  it('takes it once the payment is marked as a duplicate', async () => {
    const other = await paid('1.00', 'Else');
    const { statementId, id } = await unlinkedAdded(line('300.00', 'Missing'));
    await ok('classify_transactions', { duplicates: [{ transaction_id: id, duplicate_of: other }] });
    await add(statementId);
  });

  it('keeps it over a replaced bill that keeps the entry', async () => {
    const { statementId, id } = await unlinkedAdded(line('300.00', 'Missing'));
    const found = await corrected(statementId, line('300.00', 'Missing'), line('1.00', 'Other'));
    await ok(TOOL, {
      action: 'activate', statement_id: statementId, confirm_token: found.confirm_token, expected_revision: found.current_revision,
      reason: 'corrected', idempotency_key: randomUUID(),
    });
    await addedBefore(statementId, id);
  });

  it('keeps it after a move to another entry and an unlink there', async () => {
    const statementId = await ofA(line('300.00', 'Missing'));
    const id = (await add(statementId)).id as string;
    const found = await corrected(statementId, line('300.00', 'Missing', { posting_date: '2026-12-12' }));
    await activate(found);
    const linkId = ((await row(id)).statement_links as Body[])[0].link_id as string;
    await unlink(statementId, linkId);
    await addedBefore(statementId, id);
  });

  it('keeps it after a dropped link whose entry has a partner', async () => {
    const statementId = await ofA(line('300.00', 'Missing'));
    const id = (await add(statementId)).id as string;
    const moved = line('300.00', 'Missing', { posting_date: '2026-12-12' });
    await activate(await corrected(statementId, moved));
    // The message now says another amount, so the unchanged entry's link is to review, and the owner drops it.
    change(id, 'amount = 31000');
    await activate(await corrected(statementId, moved, line('1.00', 'Other')), true);
    await addedBefore(statementId, id);
  });

  it('does not take a pairing that is carried to a merely similar entry as added', async () => {
    const { statementId } = await unlinkedAdded(line('300.00', 'Missing'));
    const found = await corrected(statementId, line('300.00', 'Missing Shop', { posting_date: '2026-12-12' }));
    await ok(TOOL, {
      action: 'activate', statement_id: statementId, confirm_token: found.confirm_token, expected_revision: found.current_revision,
      reason: 'corrected', idempotency_key: randomUUID(),
    });
    await add(statementId);
  });

  it('keeps it after a move from another entry back to its place', async () => {
    const statementId = await ofA(line('300.00', 'Missing'), line('300.00', 'Coffee'));
    const id = (await add(statementId)).id as string;
    await unlink(statementId, ((await row(id)).statement_links as Body[])[0].link_id as string);
    const linkId = await link(statementId, id, 1);
    const found = await corrected(statementId, line('300.00', 'Missing'), line('300.00', 'Coffee', { posting_date: '2026-12-12' }));
    const items = (found.items as Body[]);
    const item = items.find((one) => one.link_id === linkId)!;
    const target = sql((db) => db.prepare(`
      SELECT id FROM ledger_statement_entries WHERE description = 'Missing' ORDER BY rowid DESC LIMIT 1
    `).pluck().get()) as string;
    await ok(TOOL, {
      action: 'activate', statement_id: statementId, confirm_token: found.confirm_token, expected_revision: found.current_revision,
      reason: 'corrected', decisions: [{ link_id: item.link_id, entry_id: target }], idempotency_key: randomUUID(),
    });
    await unlink(statementId, ((await row(id)).statement_links as Body[])[0].link_id as string);
    await addedBefore(statementId, id);
  });

  it('does not take a linked alert as added after its unlink', async () => {
    const statementId = await ofA(line('300.00', 'Missing'));
    const id = (await add(statementId)).id as string;
    await unlink(statementId, ((await row(id)).statement_links as Body[])[0].link_id as string);
    await adjust(id, 'hide');
    const other = await paid('300.00', 'Missing');
    await unlink(statementId, await link(statementId, other));
    await add(statementId);
  });

  it('does not count a candidate that was added from another entry', async () => {
    const first = await unlinkedAdded(line('300.00', 'Missing'));
    const second = await saved([[state.cardA, [line('300.00', 'Missing')]]], { statement_date: '2027-01-04' });
    await ok(TOOL, {
      action: 'confirm_overlap', statement_id: second, comparison_token: (await compare(second)).comparison_token,
      overlap_ids: [first.statementId], reason: 'two bills', idempotency_key: randomUUID(),
    });
    await add(second);
  });
});

describe('a candidate under investigation', () => {
  it.each([false, true])('refuses the entry (owner_confirmed %s)', async (confirmed) => {
    const id = await paid('120.00');
    const statementId = await ofA(line('125.00', 'Starbucks'), line('121.00', 'Starbucks'));
    const { investigation } = await investigate(statementId, id, { owner_confirmed: true });
    for (const place of [0, 1]) {
      const entry = await entryId(statementId, place);
      expect(await refusal(await addArgs(statementId, confirmed ? yes(entry) : { entry_id: entry })))
        .toMatchObject({ reason: 'under_investigation', investigation_id: investigation.investigation_id });
    }
  });
});

describe('the arguments of a confirmed addition', () => {
  it.each([
    ['reason', { owner_confirmed: true }],
    ['reason', { reason: 'x' }],
    ['reason', { owner_confirmed: true, reason: ' ' }],
    ['reason', { owner_confirmed: true, reason: 'paid by 4111 1111 1111 1111' }],
    ['owner_confirmed', { owner_confirmed: 'yes', reason: 'x' }],
  ])('refuses %s: %j', async (field, more) => {
    const error = await refused(ADD, {
      statement_id: 's', comparison_token: 't', entries: [{ entry_id: 'e', ...more }], idempotency_key: randomUUID(),
    });
    expect(error).toMatchObject({ code: 'invalid_argument', details: { field: `entries[0].${field}` } });
    expect(JSON.stringify(error)).not.toContain('4111');
    expect(state.asked).toEqual([]);
  });
});
