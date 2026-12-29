import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RegexExecutionError } from '../regex-executor';
import {
  BANK, TEMPLATE, TOOL, accounts, added, alert, asOwner, compare, fetched, line, match, ofA, ok, refused, saved, say, sql, start, stop, setUp,
  state,
  startRegex, stopRegex,
} from './statement-test-support';
import { SECOND, linked, retemplate } from './settlement-test-support';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

const TEXTS = ['Starbucks', 'Tops', 'Netflix', 'Coffee', 'Rent', 'Kiosk', '120.00', '500.00'];

let rates: ReturnType<typeof vi.fn<() => Promise<number | null>>>;

beforeAll(startRegex);
afterAll(stopRegex);

beforeEach(async () => {
  rates = vi.fn<() => Promise<number | null>>().mockResolvedValue(null);
  await start(rates);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stop();
});

const itemsOf = async (statementId: string): Promise<Body[]> => (await compare(statementId)).items as Body[];
const described = (items: Body[], description: string): Body => items.find((item) => item.entry?.description === description)!;
const amounts = (item: Body): string[] => (item.transactions as Body[]).map((row) => row.amount as string);

const change = (statement: string, ...values: unknown[]): void => { sql((db) => db.prepare(statement).run(...values)); };

describe('comparison scenario 1: scope and candidates', () => {
  it('finds what may be added and what stands in the way', async () => {
    alert('50.00', { date: '2026-12-03', merchant: 'Early', sentAt: Date.parse('2026-12-03T05:00:00Z') });
    alert('61.00', { merchant: 'Hidden' });
    alert('72.00', { merchant: 'Marked' });
    alert('83.00', { merchant: 'Nowhere', account: 'x0000' });
    alert('96.00', { merchant: 'Linked' });
    const rows = await fetched();
    const idOf = (amount: number): string => rows.find((one) => one.amount === amount)!.id as string;
    change('UPDATE ledger_transactions SET hidden = 1 WHERE id = ?', idOf(6100));
    change('UPDATE ledger_transactions SET duplicate_of = ? WHERE id = ?', idOf(5000), idOf(7200));
    await added('115.00', 'By hand');
    const statementId = await saved([
      [state.cardA, [
        line('50.00', 'Early', { transaction_date: '2026-12-03', posting_date: '2026-12-06' }),
        line('61.00', 'Hidden'), line('72.00', 'Marked'), line('83.00', 'Nowhere'), line('96.00', 'Linked'),
        line('115.00', 'By hand'), line('300.00', 'Missing'),
        line('400.00', 'Old', { transaction_date: '2026-12-01', posting_date: '2026-12-02' }),
      ]],
      [state.cardB, [line('200.00', 'Missing on B')]],
    ]);
    const first = await itemsOf(statementId);
    match(described(first, 'Linked').entry.entry_id, idOf(9600));
    const answer = await compare(statementId);
    const items = answer.items as Body[];
    expect(answer.scope).toEqual({
      account_id: state.bank, cards: [state.cardA, state.cardB], covers_account: false, from: '2026-11-26', to: '2027-01-05',
    });
    expect(Object.fromEntries(items.map((item) => [item.entry.description, [item.result, item.reasons]]))).toEqual({
      Early: ['matched', []], Hidden: ['prior_decision', ['hidden']], Marked: ['prior_decision', ['marked_duplicate']],
      Nowhere: ['ambiguous', ['unassigned']], Linked: ['prior_decision', ['linked']], 'By hand': ['matched', []],
      Missing: ['statement_only', []], Old: ['statement_only', []], 'Missing on B': ['statement_only', []],
    });
    expect(described(items, 'Missing').automatic_action).toEqual({ action: 'add', allowed: true, blocked_by: [] });
    expect(described(items, 'Old').automatic_action.blocked_by).toEqual(['outside_period']);
    expect(described(items, 'Nowhere').automatic_action).toEqual({ action: null, allowed: false, blocked_by: [] });
    await accounts({ action: 'update_card', card_id: state.cardB, identifier: null });
    expect(described(await itemsOf(statementId), 'Missing on B').automatic_action.blocked_by).toEqual(['card_unidentified']);
  });

  it('allows no action on a statement with an overlap', async () => {
    const statementId = await ofA(line('300.00', 'Missing'));
    await saved([[state.cardA, [line('1.00', 'Other')]]], { statement_date: '2027-01-04' });
    const answer = await compare(statementId);
    expect(answer.automatic_actions).toEqual({ allowed: false, blocked_by: ['overlap'] });
    expect((answer.items as Body[])[0].automatic_action).toEqual({ action: 'add', allowed: false, blocked_by: ['overlap'] });
  });
});

describe('comparison scenario 2: results', () => {
  it('gives every entry and every transaction left one of the eight results', async () => {
    rates.mockResolvedValue(34.5);
    alert('100.00', { date: '2026-12-11', merchant: 'Starbucks Coffee' });
    alert('10.00', { currency: 'USD', merchant: 'Abroad' });
    alert('130.00', { merchant: 'Tops' });
    alert('250.00', { merchant: 'Netflix' });
    alert('80.00', { merchant: 'Coffee' });
    alert('80.00', { merchant: 'Coffee' });
    alert('900.00', { merchant: 'Later', date: '2026-12-20' });
    alert('60.00', { merchant: 'Rent' });
    alert('40.00', { merchant: 'Refund' });
    for (let index = 0; index < 12; index += 1) alert('15.00', { merchant: 'Bus' });
    const rows = await fetched();
    change('UPDATE ledger_transactions SET hidden = 1 WHERE id = ?', rows.find((one) => one.amount === 6000)!.id);
    const statementId = await ofA(
      line('100.00', 'STARBUCKS SILOM BANGKOK'),
      line('350.00', 'Abroad', { original_amount: '10.00', original_currency: 'USD' }),
      line('130.00', 'Amazon Books'), line('200.00', 'Netflix'), line('80.00', 'Coffee'), line('80.00', 'Coffee'),
      line('777.00', 'Kiosk'), line('60.00', 'Rent'), line('40.00', 'Refund', { direction: 'credit' }), line('15.00', 'Bus'),
    );
    const answer = await compare(statementId);
    const items = answer.items as Body[];
    const brief = items.map((item) => [item.entry?.description ?? (item.transactions as Body[])[0].merchant_code, item.result, item.reasons]);
    expect(brief).toEqual([
      ['STARBUCKS SILOM BANGKOK', 'matched', []], ['Abroad', 'settlement_difference', ['settlement_differs']],
      ['Amazon Books', 'description_difference', ['merchant_differs']], ['Netflix', 'amount_difference', ['amount_differs']],
      ['Coffee', 'ambiguous', ['several_candidates']], ['Coffee', 'ambiguous', ['several_candidates']],
      ['Kiosk', 'statement_only', []], ['Rent', 'prior_decision', ['hidden']], ['Refund', 'statement_only', []],
      ['Bus', 'ambiguous', ['several_candidates']], ['Refund', 'ledger_only', []], ['Later', 'ledger_only', []],
    ]);
    expect(answer.counts).toEqual({
      matched: 1, settlement_difference: 1, description_difference: 1, amount_difference: 1, ambiguous: 3, statement_only: 2,
      ledger_only: 2, prior_decision: 1,
    });
    expect(items[0].transactions).toEqual([expect.objectContaining({ date: '2026-12-11', merchant_code: 'Starbucks Coffee' })]);
    expect(items[1].settlement).toEqual({ billed_amount: '350.00', base_amount: '345.00', difference: '-5.00' });
    expect(amounts(items[4])).toEqual(['80.00', '80.00']);
    expect(items[9].transactions).toHaveLength(10);
    expect(items[9].transactions_total).toBe(12);
    expect(items[10].automatic_action).toBeNull();
  });
});

describe('comparison scenario 3: gaps', () => {
  const gapCodes = (answer: Body): string[] => (answer.gaps as Body[]).map((gap) => gap.code as string);

  it('says when the fetch failed', async () => {
    const statementId = await ofA(line('300.00', 'Missing'));
    state.lineDown = true;
    const answer = await compare(statementId);
    expect(answer.incomplete).toEqual([expect.objectContaining({ source_id: BANK })]);
    expect(answer.automatic_actions.blocked_by).toContain('refresh_failed');
  });

  it('names a read that timed out, and one that waits', async () => {
    const statementId = await ofA(line('300.00', 'Missing'));
    alert('3.00', { merchant: 'Read' });
    await fetched();
    const slow = alert('1.00', { merchant: 'Slow' });
    const real = state.regex.exec.bind(state.regex);
    vi.spyOn(state.regex, 'exec').mockImplementation((pattern, flags, subject) => (subject.includes('Slow') || subject.startsWith('stuck')
      ? Promise.reject(new RegexExecutionError('timeout', 'ledger', 'pay', 'slow')) : real(pattern, flags, subject)));
    const answer = await compare(statementId);
    expect((answer.items as Body[])[0].automatic_action.blocked_by).toEqual(['failed_read']);
    expect((answer.items as Body[])[0].messages).toEqual([expect.objectContaining({ read: 'failed', raw_text: slow })]);
    // Five failures in a row stop a re-read after a template change, so the last message stays due.
    state.templates.upsert(BANK, { ...TEMPLATE, name: 'other' });
    for (let index = 0; index < 5; index += 1) say(`stuck ${index}`, Date.parse('2026-12-07T05:00:00Z'));
    alert('2.00', { merchant: 'Slower', date: '2026-12-12' });
    const later = await compare(statementId);
    expect(gapCodes(later)).toEqual(expect.arrayContaining(['unread_messages', 'failed_read', 'deferred_read']));
  });

  it('shows an unread message with the amount, a hold and a foreign alert without a rate', async () => {
    say('ใช้จ่าย 120.00 บาท');
    alert('80.00', { merchant: 'Hotel', before: 'Authorization hold ' });
    alert('10.00', { currency: 'USD', merchant: 'Kiosk' });
    const statementId = await ofA(line('120.00', 'Missing'), line('80.00', 'Hotel'),
      line('345.00', 'Kiosk', { original_amount: '10.00', original_currency: 'USD' }));
    const items = await itemsOf(statementId);
    expect(described(items, 'Missing')).toMatchObject({
      result: 'statement_only', automatic_action: { blocked_by: ['unparsed_message'] },
      messages: [{ read: 'unparsed', raw_text: 'ใช้จ่าย 120.00 บาท' }], messages_total: 1,
    });
    expect(described(items, 'Hotel')).toMatchObject({ result: 'ambiguous', reasons: ['authorization_hold'] });
    expect(described(items, 'Kiosk')).toMatchObject({ result: 'settlement_difference', reasons: ['not_valued'] });
  });

  it('does not name a transfer on another account of the chat', async () => {
    await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Savings', identifier: 'x9999' });
    alert('500.00', { account: 'x9999', merchant: 'Transfer' });
    const answer = await compare(await ofA(line('500.00', 'Payment', { direction: 'credit' }), line('500.00', 'Transfer')));
    expect((answer.items as Body[]).map((item) => [item.result, item.transactions_total])).toEqual([
      ['statement_only', 0], ['statement_only', 0],
    ]);
  });
});

describe('comparison scenario 4: token and arithmetic', () => {
  const spending = async (): Promise<unknown[]> => [
    (await ok('list_transactions')).transactions, (await ok('analyze_transactions', { group_by: ['category'] })).groups,
    (await ok('ledger_status')).settings,
  ];
  const ledger = (): unknown[] => sql((db) => (db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ledger%' AND name <> 'ledger_sources' ORDER BY name",
  ).pluck().all() as string[]).map((name) => db.prepare(`SELECT * FROM ${name}`).all()));

  it('changes the token with what it covers, and not with a comment', async () => {
    const statementId = await ofA(line('120.00'));
    const token = async (): Promise<string> => (await compare(statementId)).comparison_token as string;
    const none = await token();
    alert('120.00');
    const one = await token();
    expect(one).not.toBe(none);
    change("UPDATE ledger_transactions SET comment = 'mine'");
    expect(await token()).toBe(one);
    await saved([[state.cardA, [line('1.00', 'Other')]]], { statement_date: '2027-01-04' });
    expect(await token()).not.toBe(one);
  });

  it('shows the arithmetic of the bill beside that of the links', async () => {
    alert('115.00');
    const [{ id }] = await fetched();
    const statementId = await ofA(line('120.00'));
    const before = (await compare(statementId)).arithmetic;
    expect([before.linked_entries, before.linked[0].debits, before.extracted[0].debits]).toEqual([0, '0.00', '120.00']);
    match((await itemsOf(statementId))[0].entry.entry_id, id as string);
    const after = (await compare(statementId)).arithmetic;
    expect([after.linked_entries, after.linked[0].debits, after.extracted]).toEqual([1, '115.00', before.extracted]);
  });

  it('changes no transaction and no figure', async () => {
    alert('120.00');
    say('ใช้จ่าย 300.00 บาท');
    const statementId = await ofA(line('120.00'), line('300.00', 'Missing'));
    await fetched();
    const [figures, tables] = [await spending(), ledger()];
    await compare(statementId);
    await compare(statementId);
    expect(ledger()).toEqual(tables);
    expect(await spending()).toEqual(figures);
  });

  it('pages one comparison with one token and no further fetch', async () => {
    alert('120.00');
    const statementId = await ofA(line('1.00', 'a'), line('2.00', 'b'), line('3.00', 'c'), line('120.00'), line('5.00', 'e'));
    const first = await compare(statementId, { limit: 2 });
    expect([first.sources, first.items.length]).toEqual([expect.any(Array), 2]);
    state.asked.length = 0;
    const second = await compare(statementId, { limit: 2, cursor: first.next_cursor });
    const third = await compare(statementId, { limit: 2, cursor: second.next_cursor });
    expect([state.asked, second.sources, third.next_cursor]).toEqual([[], undefined, null]);
    expect(new Set([first, second, third].map((page) => page.comparison_token)).size).toBe(1);
    expect([first, second, third].flatMap((page) => (page.items as Body[]).map((item) => item.entry.description)))
      .toEqual(['a', 'b', 'c', 'Starbucks Silom', 'e']);
    change('UPDATE ledger_transactions SET hidden = 1');
    const error = await refused(TOOL, { action: 'compare', statement_id: statementId, limit: 2, cursor: first.next_cursor });
    expect([error.code, error.details]).toEqual(['conflict', { reason: 'stale_comparison' }]);
  });

  it('refuses a cursor of another list or other arguments', async () => {
    const statementId = await ofA(line('1.00', 'a'), line('2.00', 'b'));
    const other = await saved([[state.cardB, [line('3.00', 'c')]]], { statement_date: '2027-01-04' });
    const { next_cursor: cursor } = await compare(statementId, { limit: 1 });
    const listCursor = (await ok(TOOL, { action: 'list', limit: 1 })).next_cursor as string;
    for (const args of [
      { statement_id: other, cursor }, { statement_id: statementId, cursor: listCursor },
      { statement_id: statementId, cursor, include_raw_text: true },
    ]) {
      const error = await refused(TOOL, { action: 'compare', ...args });
      expect([error.code, error.details]).toEqual(['invalid_argument', { field: 'cursor' }]);
    }
  });
});

describe('comparison: texts and owners', () => {
  it('shows text only when asked', async () => {
    const long = alert('120.00', { after: ` ${'x'.repeat(600)}` });
    const statementId = await ofA(line('120.00'));
    expect((await itemsOf(statementId))[0].transactions[0]).not.toHaveProperty('raw_text');
    const [item] = (await compare(statementId, { include_raw_text: true })).items as Body[];
    expect(item.transactions[0].raw_text).toBe(`${long.slice(0, 499)}…`);
    expect(item.transactions[0]).not.toHaveProperty('correction_id');
  });

  it('keeps two owners apart and logs no text', async () => {
    const logged = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    for (const text of TEXTS.slice(0, 2)) alert('120.00', { merchant: text });
    const statementId = await ofA(line('120.00'));
    await compare(statementId);
    asOwner('u-bob');
    await setUp();
    state.asked.length = 0;
    const error = await refused(TOOL, { action: 'compare', statement_id: statementId });
    expect([error.code, state.asked]).toEqual(['not_found', []]);
    const items = await itemsOf(await ofA(line('120.00')));
    expect(items.map((item) => [item.result, item.transactions_total])).toEqual([['statement_only', 0]]);
    const output = logged.mock.calls.map(([chunk]) => String(chunk)).join('');
    for (const text of ['Starbucks', 'Tops', '120.00']) expect(output).not.toContain(text);
  });
});

/** An open investigation, as the tool that opens one will write it. */
const investigated = (transaction: string, entry: string | null = null): void => change(`
  INSERT INTO ledger_investigations (id, owner, transaction_id, entry, reason, evidence, opened_at, opened_by)
  VALUES (?, ?, ?, ?, 'r', 'e', 1, 'agent')`, `i-${transaction}`, state.principal.subject, transaction, entry);

const txn = async (): Promise<string> => (await fetched()).at(-1)!.id as string;

/** An alert of 125.00 THB and a bill of 130.00 THB at the same merchant. */
async function differing(): Promise<{ statementId: string; id: string; entry: string }> {
  alert('125.00');
  const id = await txn();
  const statementId = await ofA(line('130.00', 'Starbucks'));
  return { statementId, id, entry: (await itemsOf(statementId))[0].entry.entry_id as string };
}

/** A linked alert of 125.00 THB whose message is then read as 130.00 THB, unless `later` says otherwise. */
async function changedLink(later = '130.00', day = '2026-12-10', sentAt?: number): Promise<{ statementId: string; id: string }> {
  alert('125.00', { after: ` shop Starbucks acct x1111 day ${day} now ${later}`, sentAt });
  const made = await linked(line('125.00', 'Starbucks'), await txn());
  await retemplate(SECOND);
  return made;
}

/** The next read of the alerts at Starbucks fails, after a template changed. */
function failReread(): void {
  const real = state.regex.exec.bind(state.regex);
  vi.spyOn(state.regex, 'exec').mockImplementation((pattern, flags, subject) => (subject.includes('Starbucks')
    ? Promise.reject(new RegexExecutionError('timeout', 'ledger', 'pay', 'slow')) : real(pattern, flags, subject)));
  state.templates.upsert(BANK, { ...TEMPLATE, name: 'other' });
}

const entryItem = async (statementId: string): Promise<Body> => (await itemsOf(statementId)).find((item) => item.entry !== null)!;

describe('comparison scenario 5: an investigation is offered', () => {
  const ALLOWED = { action: 'investigate', allowed: true, blocked_by: [] };

  it('offers it for an amount difference', async () => {
    const { statementId } = await differing();
    expect(await entryItem(statementId)).toMatchObject({ result: 'amount_difference', automatic_action: ALLOWED });
  });

  it('offers it for a linked message that now says another amount', async () => {
    const { statementId } = await changedLink();
    expect(await entryItem(statementId)).toMatchObject({ reasons: ['linked', 'evidence_changed'], automatic_action: ALLOWED });
  });

  it('blocks it when the message of the candidate could not be read again', async () => {
    const { statementId } = await differing();
    failReread();
    expect((await entryItem(statementId)).automatic_action).toEqual({ action: 'investigate', allowed: false, blocked_by: ['failed_read'] });
  });

  it.each([['another day', '125.00', '2026-12-20'], ['the amount of the entry', '125.00', '2026-12-10']])(
    'does not offer it when the message now says %s', async (_case, amount, day) => {
      const { statementId } = await changedLink(amount, day);
      expect((await entryItem(statementId)).automatic_action.action).not.toBe('investigate');
    });

  it.each(['hidden', 'duplicate_of'])('offers nothing for a linked row that is %s', async (column) => {
    const { statementId, id } = await changedLink();
    change(`UPDATE ledger_transactions SET ${column} = ${column === 'hidden' ? '1' : 'id'} WHERE id = ?`, id);
    expect((await entryItem(statementId)).automatic_action.action).toBeNull();
  });

  it('is blocked beside a draft', async () => {
    const { statementId } = await differing();
    change("UPDATE ledger_statements SET state = 'draft'");
    expect((await entryItem(statementId)).automatic_action).toEqual({ action: 'investigate', allowed: false, blocked_by: ['draft'] });
  });

  it('is blocked beside an overlap', async () => {
    const { statementId } = await differing();
    await saved([[state.cardA, [line('1.00', 'Other')]]], { statement_date: '2027-01-04' });
    expect((await entryItem(statementId)).automatic_action).toEqual({ action: 'investigate', allowed: false, blocked_by: ['overlap'] });
  });

  it('is blocked near the cutoff', async () => {
    alert('125.00', { date: '2027-01-04' });
    const statementId = await ofA(line('130.00', 'Starbucks', { transaction_date: '2027-01-03', posting_date: '2027-01-05' }));
    expect((await entryItem(statementId)).automatic_action).toEqual({ action: 'investigate', allowed: false, blocked_by: ['near_cutoff'] });
  });

  it('judges near_cutoff of a linked row by the day under the link', async () => {
    alert('125.00', { date: '2027-01-04', after: ' shop Starbucks acct x1111 day 2027-01-04 now 130.00' });
    const made = await linked(line('125.00', 'Starbucks'), await txn());
    await retemplate(SECOND);
    expect((await entryItem(made.statementId)).automatic_action).toEqual({ action: 'investigate', allowed: false, blocked_by: ['near_cutoff'] });
  });

  it('keeps the gaps of a linked row while it is offered and drops them under investigation', async () => {
    // Sent long before the searched days, so that it stands in the way only as the message of the linked row.
    const { statementId, id } = await changedLink('130.00', '2026-12-10', Date.parse('2026-08-01T05:00:00Z'));
    await compare(statementId);
    failReread();
    change('UPDATE ledger_messages SET reread_failed_at = 1 WHERE transaction_id = ?', id);
    const gapsOf = async (): Promise<string[]> => ((await compare(statementId)).gaps as Body[]).map(({ code }) => code as string);
    expect(await gapsOf()).toContain('failed_read');
    investigated(id);
    expect(await gapsOf()).not.toContain('failed_read');
  });

  it.each(['the entry', 'a candidate', 'a linked row'])('offers nothing for %s under investigation', async (what) => {
    alert('7.00', { merchant: 'Else' });
    const other = await txn();
    const made = what === 'a linked row' ? await changedLink() : await differing();
    const before = await compare(made.statementId);
    const entry = (await entryItem(made.statementId)).entry.entry_id as string;
    if (what === 'the entry') {
      investigated(other, entry);
    } else investigated(made.id);
    const after = await compare(made.statementId);
    const item = (after.items as Body[]).find((one) => one.entry !== null)!;
    expect(item.automatic_action).toEqual({ action: null, allowed: false, blocked_by: [] });
    expect(item.reasons.at(-1)).toBe('under_investigation');
    expect(after.counts).toEqual(before.counts);
    expect(after.comparison_token).not.toBe(before.comparison_token);
  });

  it('names an investigated alert that no entry names last', async () => {
    alert('300.00', { date: '2027-01-04', merchant: 'Other' });
    const id = await txn();
    const statementId = await ofA(line('1.00', 'Kiosk'));
    investigated(id);
    const item = (await itemsOf(statementId)).find((one) => one.entry === null)!;
    expect(item.reasons.at(-1)).toBe('under_investigation');
  });
});
