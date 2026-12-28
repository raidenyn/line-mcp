import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';

import { LedgerError } from './errors';
import { type IngestOutcome, type LedgerSource, LedgerStore, type RateAnswer } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';
import type { Statement, StatementEntry, StatementSection } from './statements';
import type { ActivatedStatement, Decision, Review } from './statement-replacement';

const NOW = Date.parse('2027-01-10T05:00:00Z');
const ALICE = 'u-alice';
const ZONE = 'Asia/Bangkok';

let dir: string;
let path: string;
let store: LedgerStore;
let db: Database.Database;
let source: LedgerSource;
let account: string;
let cardA: string;
let cardB: string;

/** The first instant of noon in Bangkok of a day. */
const noon = (day: string): number => Date.parse(`${day}T12:00:00+07:00`);

function chat(owner: string, chatId: string): LedgerSource {
  store.addSource(owner, {
    provider: 'line', source_id: chatId, base_currency: 'THB', owner_timezone: ZONE, review_from: '2026-01-01',
  }, {});
  return store.listSources(owner).sources.at(-1)!;
}

const newAccount = (owner: string, chatId: string, name: string): string =>
  store.addAccount(owner, { source_id: chatId, name, identifier: null }, {}).account.id;

const newCard = (owner: string, accountId: string, name: string, identifier: string): string =>
  store.addCard(owner, { account_id: accountId, name, identifier }, {}).card.id;

function setUp(): void {
  dir = mkdtempSync(join(tmpdir(), 'switch-'));
  path = join(dir, 'bank.db');
  store = new LedgerStore(path, { steps: FINISHED_SCHEMA, now: () => NOW });
  db = new Database(path);
  source = chat(ALICE, 'c-1');
  account = newAccount(ALICE, 'c-1', 'Bank');
  cardA = newCard(ALICE, account, 'A', 'x1111');
  cardB = newCard(ALICE, account, 'B', 'x2222');
  caughtUp(NOW);
}

function tearDown(): void {
  db.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
}

beforeEach(setUp);
afterEach(tearDown);

const caughtUp = (at: number): void => {
  db.prepare('UPDATE ledger_sources SET last_caught_up_at = ? WHERE source_id = ?').run(at, 'c-1');
};

interface Publish {
  owner?: string; to?: LedgerSource; at?: number; text?: string; rates?: RateAnswer[];
  result?: 'failed' | null;
}

interface Payment extends Publish {
  date?: string; code?: string | null; account?: string | null; occurred_at?: number | null; currency?: string;
  direction?: 'in' | 'out';
}

function publish(id: string, result: IngestOutcome['result'], { owner = ALICE, to = source, at = NOW, text = `PAY ${id}`, rates = [] }: Publish): void {
  store.publishRefresh(owner, [], [{
    source: to, message: { id, createdAtMs: at, text, imported: false }, record: null, possibleDuplicates: [], result,
  }], [], rates, [to]);
}

/** A transaction read from a message of its day; its id. */
function pay(id: string, amount: number, more: Payment = {}): string {
  const { date = '2026-12-10', code = 'Starbucks', account: identifier = 'x1111', currency = 'THB', direction = 'out' } = more;
  const facts = {
    amount, currency, direction, date, occurred_at: more.occurred_at ?? null, account_identifier: identifier, merchant_code: code,
  };
  publish(id, { facts, account: { amount: null, currency: null, balance: null }, reversal: false }, { at: noon(date), ...more });
  return transactionOf(id);
}

const transactionOf = (messageId: string): string =>
  db.prepare('SELECT transaction_id FROM ledger_messages WHERE message_id = ?').pluck().get(messageId) as string;


const line = (amount: number, more: Partial<StatementEntry> = {}): StatementEntry => ({
  page: 1, transaction_date: '2026-12-10', transaction_time: null, posting_date: '2026-12-11', description: 'Starbucks Silom',
  direction: 'debit', billed_amount: amount, original_amount: null, original_currency: null, ...more,
});

const section = (card_id: string | null, ...entries: StatementEntry[]): StatementSection =>
  ({ card_id, opening_balance: 0, entries,
    closing_balance: entries.filter((e) => !e.informational).reduce((sum, e) => sum + (e.direction === 'debit' ? 1 : -1) * e.billed_amount, 0) });

function bill(sections: StatementSection[], more: Partial<Statement> = {}): Statement {
  return {
    account_id: account, statement_date: '2027-01-05', currency: 'THB', bank_reference: null,
    period_from: '2026-12-06', period_to: '2027-01-05', period_basis: 'statement', page_count: 1, pages: [1],
    opening_balance: 0, closing_balance: sections.reduce((sum, s) => sum + s.closing_balance!, 0), sections, ...more,
  };
}

/** Saves a statement and returns its id; a draft that is there is saved over. */
function save(statement: Statement, statementId?: string): string {
  const preview = store.bankStatements.preview(ALICE, statement, statementId);
  return store.bankStatements.save(ALICE, statement, {
    validationToken: preview.validation_token!, statementId, expectedRevision: preview.current_revision ?? undefined,
  }, {}).statement_id;
}

const setTransaction = (id: string, change: string): void => {
  db.prepare(`UPDATE ledger_transactions SET ${change} WHERE id = ?`).run(id);
};


const ofA = (...entries: StatementEntry[]): string => save(bill([section(cardA, ...entries)]));
const links = () => store.bankStatements.links;
const review = (id: string): Review => store.bankStatements.replacement.review(ALICE, id);
const items = (id: string) => store.bankStatements.comparison.compare(ALICE, id).items;
const entryId = (id: string, index = 0): string => items(id)[index].entry!.entry_id;
const target = (id: string) => ({ statementId: id, token: store.bankStatements.comparison.compare(ALICE, id).token });
const link = (id: string, index: number, transaction: string) => links().link(ALICE, target(id), [
  { entry_id: entryId(id, index), transaction_id: transaction, owner_confirmed: true, reason: 'mine' },
], {}).linked[0];
const unlink = (id: string, linkId: string) =>
  links().unlink(ALICE, target(id), { link_id: linkId, expected_revision: 1, reason: 'wrong' }, {});

function stage(id: string, statement: Statement): void {
  const preview = store.bankStatements.preview(ALICE, statement, id);
  store.bankStatements.stage(ALICE, statement, {
    statementId: id, expectedRevision: preview.current_revision!, validationToken: preview.replacement!.validation_token,
  }, {});
}
const stageA = (id: string, ...entries: StatementEntry[]): void => stage(id, bill([section(cardA, ...entries)]));

const tables = (): unknown[] => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ledger%' ORDER BY name")
  .pluck().all() as string[]).map((name) => db.prepare(`SELECT * FROM ${name}`).all());


const dump = tables;
const coffee = (more: Partial<StatementEntry> = {}): StatementEntry => line(100, { description: 'Coffee', ...more });
const tea = (more: Partial<StatementEntry> = {}): StatementEntry => line(200, { description: 'Tea', ...more });
const cake = (more: Partial<StatementEntry> = {}): StatementEntry => line(300, { description: 'Cake', ...more });

const replacement = () => store.bankStatements.replacement;
const rows = () => store.listTransactions(ALICE, {
  resolved: store.resolveFilter(ALICE, {}), order: 'ingest', limit: 200, text: false, changes: false, adjustments: true,
}).rows;
const row = (id: string) => rows().find((one) => one.id === id)!;
const operations = (id: string): string[] => row(id).adjustments!.map(({ operation }) => operation);
const matches = () => db.prepare('SELECT * FROM ledger_statement_matches ORDER BY id').all() as Array<{
  entry: string; transaction_id: string; state: string; link_id: string | null; replaced: string | null; updated_at: number; settlement_reversed: number;
}>;
const inState = (state: string) => matches().filter((match) => match.state === state);
/** The entry ids of the version in force, in the order of saving. */
const entriesNow = (id: string): string[] => items(id).flatMap((item) => (item.entry ? [item.entry.entry_id] : []));
/** The entry of the staged version with that description. */
const stagedEntry = (id: string, description: string, nth = 0): string =>
  store.bankStatements.staged(ALICE, id).next.entries.filter((entry) => entry.description === description)[nth].entry_id;
const linkIdOf = (id: string, transaction: string): string =>
  review(id).matches.find((match) => match.transaction_id === transaction)!.link_id;

interface More {
  decisions?: Decision[]; overlapIds?: string[]; revision?: number; token?: string; reason?: string; key?: string;
}

function activate(id: string, more: More = {}): ActivatedStatement {
  const found = review(id);
  return replacement().activate(ALICE, id, {
    token: more.token ?? found.token, expectedRevision: more.revision ?? (found.head.current_revision as number),
    reason: more.reason ?? 'corrected bill', decisions: more.decisions ?? [], overlapIds: more.overlapIds ?? [],
  }, more.key === undefined ? {} : { idempotencyKey: more.key, requestHash: more.key });
}

const move = (id: string, transaction: string, description: string, nth = 0): Decision =>
  ({ link_id: linkIdOf(id, transaction), entry_id: stagedEntry(id, description, nth) });
const drop = (id: string, transaction: string): Decision => ({ link_id: linkIdOf(id, transaction), drop: true });

/** The refusal of a call, which must leave every table as it was. */
function refusal(call: () => unknown): { reason: unknown; details: Record<string, unknown> } {
  const before = dump();
  try {
    call();
  } catch (error) {
    expect(dump()).toEqual(before);
    const { details, code } = error as LedgerError;
    const refused = (details?.refused as Array<{ reason: string }> | undefined)?.[0];
    return { reason: refused?.reason ?? details?.reason ?? code, details: details ?? {} };
  }
  throw new Error('the call was not refused');
}

/** A bill of linked coffee and tea; the staged one keeps the coffee and changes the day the tea was posted. */
function changedTea(more: Partial<StatementEntry> = {}) {
  const [kept, moved] = [pay('m1', 100), pay('m2', 200)];
  const id = ofA(coffee(), tea());
  link(id, 0, kept);
  link(id, 1, moved);
  stageA(id, coffee(), tea({ posting_date: '2026-12-12', ...more }));
  return { id, kept, moved };
}

describe('switches version and links together', () => {
  it('keeps, moves and drops, and leaves the number of payments', () => {
    const [kept, moved, dropped] = [pay('m1', 100), pay('m2', 200), pay('m3', 300)];
    const id = ofA(coffee(), tea(), cake());
    [kept, moved, dropped].forEach((transaction, index) => link(id, index, transaction));
    stageA(id, coffee(), tea({ posting_date: '2026-12-12' }));
    const count = rows().length;
    const found = review(id);
    const answer = activate(id, { decisions: [move(id, moved, 'Tea'), drop(id, dropped)] });
    expect(answer).toMatchObject({
      statement_id: id, version: 2, version_id: found.head.staged && (found.head.staged as { version_id: string }).version_id,
      previous_version_id: (found.head.active as { version_id: string }).version_id, revision: (found.head.current_revision as number) + 1,
      kept: 1, moved: [{ kind: 'link', transaction_id: moved }], dropped: [{ kind: 'link', transaction_id: dropped, still_counted: false }],
      overlaps_confirmed: [],
    });
    const [first, second] = entriesNow(id);
    expect([row(kept).statement_links[0].entry_id, row(moved).statement_links[0].entry_id]).toEqual([first, second]);
    expect(row(dropped).statement_links).toEqual([]);
    expect(rows()).toHaveLength(count);
    const record = store.bankStatements.page(ALICE, undefined, 10).statements[0];
    expect(record).toMatchObject({ state: 'open', version: 2 });
    expect(record).not.toHaveProperty('staged');
  });

  it('keeps all with no decision', () => {
    const transaction = pay('m1', 100);
    const id = ofA(coffee());
    link(id, 0, transaction);
    stageA(id, coffee(), tea());
    expect(activate(id)).toMatchObject({ kept: 1, moved: [], dropped: [] });
    expect(inState('active')).toHaveLength(1);
    expect(inState('superseded')).toHaveLength(1);
  });

  it('takes the new date of the statement only at the switch', () => {
    const id = ofA(coffee());
    stage(id, bill([section(cardA, coffee())], { statement_date: '2027-01-06' }));
    expect(store.bankStatements.page(ALICE, undefined, 10).statements[0].statement_date).toBe('2027-01-05');
    activate(id);
    expect(store.bankStatements.page(ALICE, undefined, 10).statements[0]).toMatchObject({
      statement_id: id, statement_date: '2027-01-06',
    });
  });

  it('is refused for an old link id and old entry id afterwards', () => {
    const { id, moved } = changedTea();
    const [, oldEntry] = entriesNow(id);
    const oldLink = linkIdOf(id, moved);
    activate(id, { decisions: [move(id, moved, 'Tea')] });
    expect(refusal(() => unlink(id, oldLink)).reason).toBe('stale_link');
    expect(row(moved).statement_links).toHaveLength(1);
    expect(refusal(() => links().link(ALICE, target(id), [
      { entry_id: oldEntry, transaction_id: moved, owner_confirmed: true, reason: 'x' },
    ], {})).reason).toBe('not_found');
  });
});

describe('lays the new entry over the payment', () => {
  it('moves to the corrected day and takes it back to what the message says', () => {
    const transaction = pay('m1', 100, { date: '2026-12-11' });
    const id = ofA(coffee());
    link(id, 0, transaction);
    expect(row(transaction).date).toBe('2026-12-10');
    stageA(id, coffee({ transaction_date: '2026-12-11' }));
    const before = row(transaction).revision;
    const answer = activate(id, { decisions: [move(id, transaction, 'Coffee')] });
    expect(row(transaction)).toMatchObject({ date: '2026-12-11', revision: before + 1 });
    expect(answer.moved[0]).toMatchObject({ date: '2026-12-11', revision: before + 1, link_revision: 1 });
    const [linkId] = [row(transaction).statement_links[0].link_id];
    expect(linkId).not.toBe(answer.moved[0].old_link_id);
    unlink(id, linkId);
    expect(row(transaction)).toMatchObject({ date: '2026-12-11', overrides: { assigned: false } });
  });

  it('keeps the history of a move as relink and nothing of a kept one', () => {
    const { id, kept, moved } = changedTea();
    const keptBefore = row(kept);
    activate(id, { decisions: [move(id, moved, 'Tea')], reason: 'bank fixed it' });
    expect(row(kept)).toEqual({ ...keptBefore, statement_links: row(kept).statement_links });
    expect(operations(moved)).toEqual(['link', 'relink']);
    const last = row(moved).adjustments!.at(-1)!;
    expect(last).toMatchObject({
      actor: 'owner', reason: 'bank fixed it', evidence: `Statement entry ${entriesNow(id)[1]}`,
      old_values: { linked: true, date: '2026-12-10' }, new_values: { linked: true, date: '2026-12-10' },
    });
  });

  it('keeps when a kept link was made and what it replaced', () => {
    const transaction = pay('m1', 100);
    const id = ofA(coffee());
    link(id, 0, transaction);
    const [old] = inState('active');
    stageA(id, coffee(), tea());
    activate(id);
    const [now] = inState('active');
    expect([now.replaced, now.updated_at]).toEqual([old.replaced, old.updated_at]);
    expect(now.link_id).not.toBe(old.link_id);
  });

  it('takes the instant of the message when the new entry has no time', () => {
    const transaction = pay('m1', 100, { occurred_at: noon('2026-12-10') });
    const id = ofA(coffee({ transaction_time: '12:00:30' }));
    link(id, 0, transaction);
    stageA(id, coffee());
    activate(id, { decisions: [move(id, transaction, 'Coffee')] });
    expect(row(transaction).occurred_at).toBe(noon('2026-12-10'));
  });

  it('accepts a corrected card for a row without one', () => {
    const transaction = pay('m1', 100, { account: 'x9999' });
    const id = ofA(coffee());
    link(id, 0, transaction);
    stage(id, bill([section(cardB, coffee())]));
    activate(id, { decisions: [move(id, transaction, 'Coffee')] });
    expect(row(transaction)).toMatchObject({ card: { id: cardB } });
  });
});

describe('takes a settlement along', () => {
  const settle = (id: string, amount: number): void => {
    db.prepare('UPDATE ledger_transactions SET settled_amount = ?, settled_entry = ? WHERE id = ?').run(amount, 'e-old', id);
  };
  const settlement = (id: string) => db.prepare('SELECT settled_amount, settled_entry FROM ledger_transactions WHERE id = ?')
    .get(id) as { settled_amount: number | null; settled_entry: string | null };
  const none = { settled_amount: null, settled_entry: null };
  const foreign = (billed: number, more: Partial<StatementEntry> = {}): StatementEntry =>
    line(billed, { description: 'Coffee', original_amount: 10000, original_currency: 'USD', ...more });

  /** A purchase of 100.00 USD linked to the entry of it, and settled. */
  const settled = () => {
    const transaction = pay('m1', 10000, { currency: 'USD' });
    const id = ofA(foreign(349500));
    link(id, 0, transaction);
    settle(transaction, 349500);
    return { transaction, id };
  };

  it('to the billed amount of the new entry, and an unlink gives back what was there before the link', () => {
    const { transaction, id } = settled();
    stageA(id, foreign(350000));
    activate(id, { decisions: [move(id, transaction, 'Coffee')] });
    const [entry] = entriesNow(id);
    expect(settlement(transaction)).toEqual({ settled_amount: 350000, settled_entry: entry });
    unlink(id, row(transaction).statement_links[0].link_id);
    expect(settlement(transaction)).toEqual(none);
  });

  it('also when the original is in the base currency', () => {
    const transaction = pay('m1', 100000);
    const original = (billed: number): StatementEntry =>
      line(billed, { description: 'Coffee', original_amount: 100000, original_currency: 'THB' });
    const id = ofA(original(101000));
    link(id, 0, transaction);
    settle(transaction, 101000);
    stageA(id, original(101200));
    activate(id, { decisions: [move(id, transaction, 'Coffee')] });
    expect(settlement(transaction).settled_amount).toBe(101200);
  });

  it.each<[string, Partial<StatementEntry>]>([
    ['no original', { original_amount: null, original_currency: null }],
    ['another currency', { original_currency: 'EUR' }],
  ])('and drops it for an entry with %s', (_name, change) => {
    const { transaction, id } = settled();
    stageA(id, foreign(350000, change));
    activate(id, { decisions: [move(id, transaction, 'Coffee')] });
    expect(settlement(transaction)).toEqual(none);
  });

  it('that stays when a move is refused for another amount of the same currency', () => {
    const { transaction, id } = settled();
    stageA(id, foreign(350000, { original_amount: 10100 }));
    expect(refusal(() => activate(id, { decisions: [move(id, transaction, 'Coffee')] })).reason).toBe('amount_differs');
    expect(settlement(transaction).settled_amount).toBe(349500);
  });

  it('and gives none to a row without one, also when what the link replaced had one', () => {
    const { transaction, id } = settled();
    db.exec(`UPDATE ledger_statement_matches SET replaced = json_set(replaced, '$.settlement', json('{"amount":7,"entry":"e-x"}'))`);
    db.exec('UPDATE ledger_transactions SET settled_amount = NULL, settled_entry = NULL');
    stageA(id, foreign(350000));
    activate(id, { decisions: [move(id, transaction, 'Coffee')] });
    expect(settlement(transaction)).toEqual(none);
  });

  it.each<[string, () => StatementEntry[]]>([['kept', () => [foreign(349500), tea()]], ['moved', () => [foreign(350000)]]])(
    'and the reversal of a %s link', (name, entries) => {
      const { transaction, id } = settled();
      db.exec('UPDATE ledger_statement_matches SET settlement_reversed = 1');
      stageA(id, ...entries());
      activate(id, name === 'kept' ? {} : { decisions: [move(id, transaction, 'Coffee')] });
      expect(inState('active')).toMatchObject([{ settlement_reversed: 1 }]);
    },
  );

  it('there and back', () => {
    const { transaction, id } = settled();
    for (const billed of [350000, 349500]) {
      stageA(id, foreign(billed));
      activate(id, { decisions: [move(id, transaction, 'Coffee')] });
    }
    expect(settlement(transaction).settled_amount).toBe(349500);
    unlink(id, row(transaction).statement_links[0].link_id);
    expect(settlement(transaction)).toEqual(none);
  });
});

describe('leaves a dropped payment', () => {
  const dropping = () => {
    const transaction = pay('m1', 100);
    const id = ofA(coffee());
    link(id, 0, transaction);
    stageA(id, tea());
    return { id, transaction };
  };

  it('in lists and totals as before the link', () => {
    const { id, transaction } = dropping();
    const before = row(transaction);
    activate(id, { decisions: [drop(id, transaction)] });
    expect(row(transaction)).toMatchObject({ date: before.date, statement_links: [] });
    expect(operations(transaction)).toEqual(['link', 'unlink']);
  });

  it.each<[string, string, boolean]>([
    ['an added one', "origin = 'statement'", true],
    ['a hidden added one', "origin = 'statement', hidden = 1", false],
    ['a marked added one', "origin = 'statement', duplicate_of = id", false],
  ])('says whether %s is still counted', (_name, change, counted) => {
    const { id, transaction } = dropping();
    setTransaction(transaction, change);
    expect(activate(id, { decisions: [drop(id, transaction)] }).dropped[0].still_counted).toBe(counted);
  });
});

describe('remembers what the owner undid', () => {
  const rejectedEntries = (transaction: string) => inState('rejected')
    .filter((match) => match.transaction_id === transaction && match.link_id === null).map((match) => match.entry);

  const unlinked = (changes: Partial<StatementEntry>) => {
    const transaction = pay('m1', 100);
    const id = ofA(coffee());
    unlink(id, link(id, 0, transaction).link_id);
    // The added line makes the unchanged entry something that can be staged.
    stageA(id, coffee(changes), cake());
    return { id, transaction };
  };

  it('with the unchanged entry', () => {
    const { id, transaction } = unlinked({});
    activate(id);
    expect(rejectedEntries(transaction)).toEqual(entriesNow(id).slice(0, 1));
    expect(items(id)[0].reasons).toContain('pairing_rejected');
  });

  it('with a changed entry that could be paired', () => {
    const { id, transaction } = unlinked({ description: 'Coffee shop' });
    activate(id);
    expect(rejectedEntries(transaction)).toEqual(entriesNow(id).slice(0, 1));
    expect(items(id)[0].reasons).toContain('pairing_rejected');
  });

  it('but not with one of another amount', () => {
    const { id, transaction } = unlinked({ billed_amount: 101 });
    activate(id);
    expect(rejectedEntries(transaction)).toEqual([]);
  });

  it('with the first entry, also for a payment that is linked to another one', () => {
    const transaction = pay('m1', 100, { date: '2026-12-11' });
    const id = ofA(coffee(), coffee({ transaction_date: '2026-12-12', posting_date: '2026-12-13' }));
    unlink(id, link(id, 0, transaction).link_id);
    link(id, 1, transaction);
    stageA(id, coffee({ description: 'Coffee shop' }), coffee({ transaction_date: '2026-12-12', posting_date: '2026-12-13' }));
    activate(id);
    const [first, second] = entriesNow(id);
    expect(rejectedEntries(transaction)).toContain(first);
    expect(rejectedEntries(transaction)).not.toContain(second);
  });

  it('also for a payment that is linked to another statement', () => {
    const transaction = pay('m1', 100);
    const id = ofA(coffee());
    unlink(id, link(id, 0, transaction).link_id);
    const other = save(bill([section(cardA, coffee({ transaction_date: '2026-12-10', posting_date: '2026-12-10' }))],
      { statement_date: '2026-12-09', period_from: '2026-11-07', period_to: '2026-12-09', bank_reference: 'B-2' }));
    store.bankStatements.overlapReviews.confirm(ALICE, target(other), { ids: [id], reason: 'two bills' }, {});
    link(other, 0, transaction);
    stageA(id, coffee({ description: 'Coffee shop' }));
    activate(id);
    expect(rejectedEntries(transaction)).toContain(entriesNow(id)[0]);
  });

  it('of a dropped link with each new entry that could be paired, but not the one it moved to', () => {
    const transaction = pay('m1', 100);
    const id = ofA(coffee());
    link(id, 0, transaction);
    stageA(id, coffee({ posting_date: '2026-12-12' }), coffee({ posting_date: '2026-12-13' }));
    activate(id, { decisions: [drop(id, transaction)] });
    expect(rejectedEntries(transaction).sort()).toEqual(entriesNow(id).sort());
  });

  it('of a moved link has none on the entry that got the payment', () => {
    const transaction = pay('m1', 100);
    const id = ofA(coffee());
    unlink(id, link(id, 0, transaction).link_id);
    link(id, 0, transaction);
    stageA(id, coffee({ posting_date: '2026-12-12' }));
    activate(id, { decisions: [move(id, transaction, 'Coffee')] });
    expect(rejectedEntries(transaction)).toEqual([]);
  });

  it('with an unassigned alert whose identifier is registered afterwards', () => {
    const transaction = pay('m1', 100, { account: 'x9999' });
    const id = ofA(coffee());
    unlink(id, link(id, 0, transaction).link_id);
    stageA(id, coffee({ description: 'Coffee shop' }));
    activate(id);
    store.updateCard(ALICE, cardA, { identifier: 'x9999' }, {});
    expect(items(id)[0].reasons).toContain('pairing_rejected');
  });

  it('a rejected reference with no posted entry', () => {
    const transaction = pay('m1', 100);
    const restated = coffee({ informational: true });
    const id = save(bill([{ card_id: cardA, opening_balance: 0, closing_balance: 0, entries: [restated] }]));
    unlink(id, link(id, 0, transaction).link_id);
    stageA(id, coffee());
    activate(id);
    expect(rejectedEntries(transaction)).toEqual([]);
  });
});

describe('takes an adopted original along', () => {
  const columns = (id: string) => db.prepare(
    'SELECT settled_amount, settled_entry, adopted_amount, adopted_currency FROM ledger_transactions WHERE id = ?',
  ).get(id) as { settled_amount: number | null; settled_entry: string | null; adopted_amount: number | null; adopted_currency: string | null };
  const none = { settled_amount: null, settled_entry: null, adopted_amount: null, adopted_currency: null };
  const foreign = (billed: number, more: Partial<StatementEntry> = {}): StatementEntry =>
    line(billed, { description: 'Coffee', original_amount: 10000, original_currency: 'USD', ...more });
  const adopt = (id: string, billed: number, entry = 'e-old'): void => {
    db.prepare(`UPDATE ledger_transactions SET settled_amount = ?, settled_entry = ?, adopted_amount = 10000, adopted_currency = 'USD'
      WHERE id = ?`).run(billed, entry, id);
  };

  /** A payment of 3,485.00 THB linked to an entry of 100.00 USD, and its original adopted under the link. */
  const adopted = () => {
    const transaction = pay('m1', 348500);
    const id = ofA(foreign(349500));
    link(id, 0, transaction);
    adopt(transaction, 349500);
    return { transaction, id };
  };
  const movedTo = (id: string, transaction: string, entry: StatementEntry): void => {
    stageA(id, entry);
    activate(id, { decisions: [move(id, transaction, 'Coffee')] });
  };
  const unlinked = (id: string, transaction: string): void => {
    unlink(id, row(transaction).statement_links[0].link_id);
  };

  it('to a corrected billed amount, and an unlink gives back what was there before the link', () => {
    const { transaction, id } = adopted();
    movedTo(id, transaction, foreign(350000));
    expect(columns(transaction)).toEqual({ settled_amount: 350000, settled_entry: entriesNow(id)[0], adopted_amount: 10000, adopted_currency: 'USD' });
    unlinked(id, transaction);
    expect(columns(transaction)).toEqual(none);
  });

  it.each<[string, Partial<StatementEntry>]>([
    ['101.00 USD', { original_amount: 10100 }],
    ['100.00 EUR', { original_currency: 'EUR' }],
    ['no original', { billed_amount: 349500, original_amount: null, original_currency: null }],
  ])('and refuses a move to an entry of %s', (_name, change) => {
    const { transaction, id } = adopted();
    const before = columns(transaction);
    stageA(id, foreign(350000, change));
    expect(refusal(() => activate(id, { decisions: [move(id, transaction, 'Coffee')] })).reason).toBe('amount_differs');
    expect(columns(transaction)).toEqual(before);
  });

  it('remembers a rejected pairing of the adopted row when the billed amount is corrected', () => {
    const transaction = pay('m1', 348500);
    const id = ofA(foreign(349500));
    link(id, 0, transaction);
    unlinked(id, transaction);
    adopt(transaction, 349500, entriesNow(id)[0]);
    stageA(id, foreign(350000));
    activate(id);
    expect(inState('rejected').filter((match) => match.link_id === null).map((match) => match.entry))
      .toContain(entriesNow(id)[0]);
    expect(items(id)[0].reasons).toContain('pairing_rejected');
  });

  it('with a kept link', () => {
    const { transaction, id } = adopted();
    const before = columns(transaction);
    stageA(id, foreign(349500), tea());
    activate(id);
    expect(columns(transaction)).toEqual(before);
  });

  it('not with a dropped link', () => {
    const { transaction, id } = adopted();
    stageA(id, tea());
    activate(id, { decisions: [drop(id, transaction)] });
    expect(columns(transaction)).toEqual(none);
  });

  it('that was adopted before the link, which an unlink after a move gives back', () => {
    const transaction = pay('m1', 348500);
    adopt(transaction, 349500);
    const before = columns(transaction);
    const id = ofA(foreign(349500));
    link(id, 0, transaction);
    movedTo(id, transaction, foreign(350000));
    expect(columns(transaction)).toMatchObject({ settled_amount: 350000, adopted_amount: 10000 });
    unlinked(id, transaction);
    expect(columns(transaction)).toEqual(before);
  });

  it('there and back', () => {
    const { transaction, id } = adopted();
    for (const billed of [350000, 349500]) movedTo(id, transaction, foreign(billed));
    expect(columns(transaction)).toMatchObject({ settled_amount: 349500, adopted_amount: 10000 });
    unlinked(id, transaction);
    expect(columns(transaction)).toEqual(none);
  });

  it('with a reference, which a move to an entry without an original does not refuse', () => {
    const transaction = pay('m1', 100);
    const id = save(bill([{ card_id: cardA, opening_balance: 0, closing_balance: 0, entries: [coffee({ informational: true })] }]));
    link(id, 0, transaction);
    adopt(transaction, 100);
    stageA(id, coffee({ informational: true, posting_date: '2026-12-12' }));
    expect(activate(id, { decisions: [move(id, transaction, 'Coffee')] }).moved).toMatchObject([{ kind: 'reference' }]);
  });

  it('into an ordinary settlement of the new billed amount', () => {
    const { transaction, id } = adopted();
    adopt(transaction, 340000, entriesNow(id)[0]);
    const { link_id } = row(transaction).statement_links[0];
    store.adjustTransactions(ALICE, [{
      transaction_id: transaction, expected_revision: row(transaction).revision, operation: 'set_settlement', target: null,
      refund: null, link_id, owner_confirmed: true, reason: 'r', evidence: 'e',
    }], {});
    expect(columns(transaction)).toMatchObject({ settled_amount: 349500, adopted_amount: 10000, adopted_currency: 'USD' });
  });
});

describe('treats references like links', () => {
  const restating = () => {
    const [first, second] = [pay('m1', 100), pay('m2', 200)];
    const kept = coffee({ informational: true });
    const changed = tea({ informational: true });
    const id = save(bill([{ card_id: cardA, opening_balance: 0, closing_balance: 0, entries: [kept, changed] }]));
    link(id, 0, first);
    link(id, 1, second);
    stageA(id, kept, tea());
    return { id, first, second };
  };

  it('keeps one, and lets the other only be dropped', () => {
    const { id, second } = restating();
    expect(refusal(() => activate(id, { decisions: [move(id, second, 'Tea')] })).reason).toBe('other_kind');
    const before = [row(second), dump().length];
    const answer = activate(id, { decisions: [drop(id, second)] });
    expect(answer).toMatchObject({ kept: 1, dropped: [{ kind: 'reference', transaction_id: second, still_counted: false }] });
    expect(row(second)).toEqual(before[0]);
    expect(inState('reference')).toHaveLength(1);
  });

  it('moves one and changes no payment', () => {
    const transaction = pay('m1', 100);
    const restated = coffee({ informational: true });
    const id = save(bill([{ card_id: cardA, opening_balance: 0, closing_balance: 0, entries: [restated] }]));
    link(id, 0, transaction);
    const before = row(transaction);
    stageA(id, coffee({ informational: true, posting_date: '2026-12-12' }));
    const answer = activate(id, { decisions: [move(id, transaction, 'Coffee')] });
    expect(answer.moved).toMatchObject([{ kind: 'reference', revision: before.revision }]);
    expect(row(transaction)).toEqual(before);
  });

  it('answers a reference with what the payment is after all moves, also when it is decided first', () => {
    const transaction = pay('m1', 100);
    const restated = { description: 'Coffee again', informational: true };
    const id = save(bill([section(cardA, coffee(), coffee(restated))], { closing_balance: 100 }));
    link(id, 0, transaction);
    links().link(ALICE, target(id), [{
      entry_id: entryId(id, 1), transaction_id: transaction, owner_confirmed: true, reason: 'the same',
    }], {});
    const day = { transaction_date: '2026-12-11', posting_date: '2026-12-12' };
    stageA(id, coffee(day), coffee({ ...restated, ...day }));
    const decisions = [move(id, transaction, 'Coffee again'), move(id, transaction, 'Coffee')];
    decisions[0].link_id = review(id).matches.find(({ kind }) => kind === 'reference')!.link_id;
    decisions[1].link_id = review(id).matches.find(({ kind }) => kind === 'link')!.link_id;
    const { moved } = activate(id, { decisions });
    const { revision, date } = row(transaction);
    expect(moved.map((one) => [one.kind, one.revision, one.date])).toEqual([['reference', revision, date], ['link', revision, date]]);
  });
});

describe('takes confirmed overlaps along', () => {
  const overlapping = () => {
    const id = ofA(coffee());
    const other = save(bill([section(cardA, tea({ transaction_date: '2026-12-05', posting_date: '2026-12-05' }))],
      { statement_date: '2026-12-05', period_from: '2026-11-06', period_to: '2026-12-05' }));
    const confirmIt = () => store.bankStatements.overlapReviews.confirm(ALICE, target(id), { ids: [other], reason: 'two' }, {});
    return { id, other, confirmIt };
  };
  const overlapsNow = () => store.bankStatements.page(ALICE, undefined, 10).statements.map((s) => s.overlaps[0]?.reviewed);

  it('refuses a new coverage that shares a day without the id, and succeeds with it', () => {
    const { id, other, confirmIt } = overlapping();
    stage(id, bill([section(cardA, coffee())], { period_from: '2026-12-05' }));
    expect(refusal(() => activate(id))).toMatchObject({ reason: 'overlap_unreviewed', details: { statement_ids: [other] } });
    expect(activate(id, { overlapIds: [other] })).toMatchObject({ overlaps_confirmed: [other] });
    expect(overlapsNow()).toEqual([true, true]);
    expect(confirmIt).toBeDefined();
  });

  it('holds when the coverage stays', () => {
    const { id, confirmIt } = overlapping();
    stage(id, bill([section(cardA, coffee())], { period_from: '2026-12-05' }));
    activate(id, { overlapIds: review(id).head.overlaps.map((o) => o.statement_id) });
    confirmIt();
    stage(id, bill([section(cardA, coffee(), cake())], { period_from: '2026-12-05' }));
    expect(activate(id)).toMatchObject({ overlaps_confirmed: [] });
    expect(overlapsNow()).toEqual([true, true]);
  });
});

describe('refuses in order', () => {
  it('writes_disabled before an unknown statement', () => {
    store.close();
    store = new LedgerStore(path, { steps: FINISHED_SCHEMA, now: () => NOW, reconciliationWrites: false });
    const call = () => replacement().activate(ALICE, 'nobody', {
      token: 't', expectedRevision: 1, reason: 'r', decisions: [], overlapIds: [],
    }, {});
    expect(refusal(call).reason).toBe('writes_disabled');
  });

  it('not_found before another revision', () => {
    const call = () => replacement().activate(ALICE, 'nobody', {
      token: 't', expectedRevision: 9, reason: 'r', decisions: [], overlapIds: [],
    }, {});
    expect(refusal(call).reason).toBe('not_found');
  });

  const plain = (id: string, more: Partial<{ revision: number; token: string }>) => () => replacement().activate(ALICE, id, {
    token: more.token ?? 't', expectedRevision: more.revision ?? 1, reason: 'r', decisions: [], overlapIds: [],
  }, {});

  it('another revision before nothing_staged, with the current one', () => {
    const id = ofA(coffee());
    expect(refusal(plain(id, { revision: 7 }))).toMatchObject({ details: { current_revision: 1 } });
    expect(refusal(plain(id, {})).reason).toBe('nothing_staged');
  });

  it('blocked for a draft before the token', () => {
    const id = ofA(coffee());
    stage(id, bill([section(cardA, coffee(), tea())], { page_count: 2 }));
    expect(refusal(plain(id, { revision: 2 }))).toMatchObject({ reason: 'blocked', details: { blocked_by: ['draft'] } });
  });

  it('statement_exists before the token', () => {
    const id = ofA(coffee());
    stage(id, bill([section(cardA, coffee(), tea())], { statement_date: '2026-12-05', period_from: '2026-11-06', period_to: '2026-12-05' }));
    save(bill([section(cardA, cake({ transaction_date: '2026-11-20', posting_date: '2026-11-20' }))],
      { statement_date: '2026-12-05', period_from: '2026-10-06', period_to: '2026-11-05' }));
    expect(refusal(plain(id, { revision: 2 })).reason).toBe('statement_exists');
  });

  it('stale_token before a decision that is not in the review', () => {
    const { id } = changedTea();
    const call = () => activate(id, { token: 'x', decisions: [{ link_id: 'nope', drop: true }] });
    expect(refusal(call).reason).toBe('stale_token');
  });

  it('a link that is not of the version before one that is kept, and that before undecided', () => {
    const { id, kept } = changedTea();
    const keptLink = linkIdOf(id, kept);
    expect(refusal(() => activate(id, { decisions: [{ link_id: 'nope', drop: true }] })))
      .toMatchObject({ reason: 'not_found', details: { field: 'decisions[0].link_id' } });
    expect(refusal(() => activate(id, { decisions: [{ link_id: keptLink, drop: true }] })))
      .toMatchObject({ reason: 'not_in_review', details: { link_id: keptLink } });
  });

  it('undecided with the links, before an overlap', () => {
    const { id, moved } = changedTea();
    expect(refusal(() => activate(id, { overlapIds: ['nope'] })))
      .toMatchObject({ reason: 'undecided', details: { link_ids: [linkIdOf(id, moved)] } });
    expect(refusal(() => activate(id, { overlapIds: ['nope'], decisions: [drop(id, moved)] })))
      .toMatchObject({ reason: 'not_found', details: { field: 'overlap_ids[0]' } });
  });

  it('an unknown entry before a move that does not fit', () => {
    const { id, moved } = changedTea({ billed_amount: 201 });
    const bad: Decision = { link_id: linkIdOf(id, moved), entry_id: 'nope' };
    expect(refusal(() => activate(id, { decisions: [bad] })))
      .toMatchObject({ reason: 'not_found', details: { field: 'decisions[0].entry_id' } });
  });

  it.each<[string, (transaction: string) => void, string]>([
    ['amount_differs', () => undefined, 'amount_differs'],
    ['hidden', (transaction) => setTransaction(transaction, 'hidden = 1'), 'hidden'],
    ['marked_duplicate', (transaction) => setTransaction(transaction, 'duplicate_of = id'), 'marked_duplicate'],
  ])('names a move that does not fit: %s', (_name, change, reason) => {
    const { id, moved } = changedTea({ billed_amount: 201 });
    change(moved);
    const found = refusal(() => activate(id, { decisions: [move(id, moved, 'Tea')] }));
    expect(found).toMatchObject({ reason });
    expect((found.details.refused as object[])[0]).toMatchObject({ field: 'decisions[0]', transaction_id: moved, link_id: linkIdOf(id, moved) });
  });

  it('entry_linked for an entry that a kept link has', () => {
    const { id, moved } = changedTea();
    expect(refusal(() => activate(id, { decisions: [move(id, moved, 'Coffee')] })).reason).toBe('entry_linked');
  });

  it('allows another billed amount of a purchase abroad', () => {
    const transaction = pay('m1', 1000, { currency: 'USD' });
    const abroad = { original_amount: 1000, original_currency: 'USD', description: 'Coffee' };
    const id = ofA(line(35000, abroad));
    link(id, 0, transaction);
    stageA(id, line(36000, abroad));
    const before = row(transaction).amount;
    activate(id, { decisions: [move(id, transaction, 'Coffee')] });
    expect(row(transaction).amount).toBe(before);
    expect(items(id)[0].settlement).not.toBeNull();
  });

  it('a second call with the same token as another revision', () => {
    const id = ofA(coffee());
    stageA(id, coffee(), tea());
    const found = review(id);
    const same = { token: found.token, revision: found.head.current_revision as number };
    activate(id, same);
    expect(refusal(() => replacement().activate(ALICE, id, {
      token: same.token, expectedRevision: same.revision, reason: 'r', decisions: [], overlapIds: [],
    }, {})).details).toMatchObject({ current_revision: same.revision + 1 });
  });

  it('a link made after the review as stale', () => {
    const transaction = pay('m1', 100);
    const id = ofA(coffee());
    stageA(id, coffee(), tea());
    const { token } = review(id);
    link(id, 0, transaction);
    expect(refusal(() => activate(id, { token })).reason).toBe('stale_token');
    expect(row(transaction).statement_links).toHaveLength(1);
  });
});

describe('is all or nothing', () => {
  const everything = () => {
    const [kept, moved, dropped, referred, rejected] = [pay('m1', 100), pay('m2', 200), pay('m3', 300), pay('m4', 400), pay('m5', 500)];
    const restated = line(400, { description: 'Pie', informational: true });
    const plate = line(500, { description: 'Plate' });
    const id = save(bill([{
      card_id: cardA, opening_balance: 0, closing_balance: 1100, entries: [coffee(), tea(), cake(), restated, plate],
    }]));
    link(id, 0, kept);
    link(id, 1, moved);
    link(id, 2, dropped);
    link(id, 3, referred);
    unlink(id, link(id, 4, rejected).link_id);
    const other = save(bill([section(cardA, line(900, { description: 'Old', transaction_date: '2026-12-05', posting_date: '2026-12-05' }))],
      { statement_date: '2026-12-05', period_from: '2026-11-06', period_to: '2026-12-05' }));
    stage(id, bill([{
      card_id: cardA, opening_balance: 0, closing_balance: 800,
      entries: [coffee(), tea({ posting_date: '2026-12-12' }), restated, plate],
    }], { period_from: '2026-12-05' }));
    const decisions = [move(id, moved, 'Tea'), drop(id, dropped)];
    return { id, decisions, overlapIds: [other] };
  };

  it.each([
    'UPDATE ON ledger_statement_matches', 'INSERT ON ledger_statement_matches', 'UPDATE ON ledger_transactions',
    'DELETE ON ledger_decided_evidence', 'INSERT ON ledger_decided_evidence', 'INSERT ON ledger_adjustments',
    'UPDATE ON ledger_statements', 'INSERT ON ledger_statement_overlap_reviews', 'INSERT ON ledger_idempotency',
  ])('after a failure at %s', (event) => {
    const { id, decisions, overlapIds } = everything();
    const found = review(id);
    const same = {
      decisions, overlapIds, token: found.token, revision: found.head.current_revision as number, key: 'k-1',
    };
    db.exec(`CREATE TRIGGER fail BEFORE ${event} BEGIN SELECT RAISE(ABORT, 'injected'); END`);
    const before = dump();
    expect(() => activate(id, same)).toThrow('injected');
    expect(dump()).toEqual(before);
    store.close();
    store = new LedgerStore(path, { steps: FINISHED_SCHEMA, now: () => NOW });
    expect(dump()).toEqual(before);
    db.exec('DROP TRIGGER fail');
    expect(activate(id, same)).toMatchObject({ kept: 2, moved: [{ kind: 'link' }], dropped: [{ kind: 'link' }] });
  });
});

describe('switches the hard cases', () => {
  it('swaps two links', () => {
    const [first, second] = [pay('m1', 100), pay('m2', 100)];
    const id = ofA(coffee(), coffee({ posting_date: '2026-12-12' }));
    link(id, 0, first);
    link(id, 1, second);
    stageA(id, coffee({ posting_date: '2026-12-13' }), coffee({ posting_date: '2026-12-14' }));
    activate(id, { decisions: [move(id, first, 'Coffee', 1), move(id, second, 'Coffee', 0)] });
    const [one, two] = entriesNow(id);
    expect([row(first).statement_links[0].entry_id, row(second).statement_links[0].entry_id]).toEqual([two, one]);
  });

  it('goes back to the first bill, and an unlink gives back what was there before the first link', () => {
    const transaction = pay('m1', 100, { date: '2026-12-11' });
    const id = ofA(coffee());
    link(id, 0, transaction);
    const [oldest] = inState('active');
    for (const day of ['2026-12-11', '2026-12-10']) {
      stageA(id, coffee({ transaction_date: day }));
      activate(id, { decisions: [move(id, transaction, 'Coffee')] });
    }
    expect(inState('active')[0].replaced).toBe(oldest.replaced);
    unlink(id, row(transaction).statement_links[0].link_id);
    expect(row(transaction)).toMatchObject({ date: '2026-12-11' });
    expect(refusal(() => unlink(id, oldest.link_id!)).reason).toBe('stale_link');
  });

  it.each<[string, string, string]>([
    ['hidden', 'hidden = 1', 'hidden'],
    ['in question', 'duplicate_of = id', 'marked_duplicate'],
  ])('moves no payment that is %s, and keeps it with an unchanged entry', (_name, change, reason) => {
    const { id, kept, moved } = changedTea();
    setTransaction(kept, change);
    setTransaction(moved, change);
    expect(refusal(() => activate(id, { decisions: [move(id, moved, 'Tea')] })).reason).toBe(reason);
    expect(activate(id, { decisions: [drop(id, moved)] })).toMatchObject({ kept: 1, dropped: [{ transaction_id: moved }] });
  });

  it('refuses a move of a payment with a pending correction', () => {
    const { id, moved } = changedTea();
    db.prepare(`
      INSERT INTO ledger_corrections (id, owner, transaction_id, proposed_at, amount, currency, direction, date, account_identifier, merchant_code)
      VALUES ('p', ?, ?, 1, 999, 'THB', 'out', '2026-12-10', 'x1111', 'Starbucks')
    `).run(ALICE, moved);
    expect(refusal(() => activate(id, { decisions: [move(id, moved, 'Tea')] })).reason).toBe('correction_pending');
  });

  it('keeps the late alert as it was', () => {
    const id = ofA(coffee());
    const added = store.bankStatements.additions.add(ALICE, target(id), [{ entry_id: entriesNow(id)[0], date: null }], {}).rows[0].id;
    const alert = pay('m1', 100);
    const names = () => [row(added).possible_duplicates, row(alert).possible_duplicates];
    const before = names();
    expect(before).toEqual([[alert], [added]]);
    stageA(id, coffee({ posting_date: '2026-12-12' }));
    activate(id, { decisions: [move(id, added, 'Coffee')] });
    expect(names()).toEqual(before);
  });

  /** An added coffee that the bill dated nine days early, and the same bill with the day corrected. */
  const misdated = () => {
    const id = ofA(coffee({ transaction_date: '2026-12-01' }));
    const added = store.bankStatements.additions.add(ALICE, target(id), [{ entry_id: entriesNow(id)[0], date: null }], {}).rows[0].id;
    const correct = () => {
      stageA(id, coffee({ transaction_date: '2026-12-10' }));
      activate(id, { decisions: [move(id, added, 'Coffee')] });
    };
    return { added, correct };
  };
  const hints = (...ids: string[]) => ids.map((id) => row(id).possible_duplicates);

  it('names the alert of the corrected day after a move, whether it came before the switch or after it', () => {
    const { added, correct } = misdated();
    const early = pay('m1', 100);
    expect(hints(added, early)).toEqual([[], []]);
    correct();
    const late = pay('m2', 100);
    expect(hints(added, early, late)).toEqual([[early, late], [added], [added]]);
  });

  it('no longer names an alert of the misread day after a move', () => {
    const { added, correct } = misdated();
    const alert = pay('m1', 100, { date: '2026-12-01' });
    expect(hints(added, alert)).toEqual([[alert], [added]]);
    correct();
    expect(hints(added, alert)).toEqual([[], []]);
  });
});

describe('switches the longest bill', () => {
  let own: { dir: string; store: LedgerStore; db: Database.Database };
  let id: string;
  let found: Review;
  let decisions: Decision[];

  // Preparing takes longer than the switch, so it stands outside the test, on a ledger of its own.
  beforeAll(() => {
    setUp();
    own = { dir, store, db };
    const insert = db.prepare(`
      INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, account_identifier,
        merchant_code, state, base_amount)
      VALUES (?, ?, 1, ?, 1, ?, 'THB', 'out', '2026-12-10', 'x1111', 'Shop', 'unidentified', ?)
    `);
    db.transaction(() => {
      for (let index = 0; index < 500; index += 1) insert.run(`t${index}`, ALICE, index + 1, 1000 + index, 1000 + index);
    })();
    const entries = (posted: (index: number) => string) => Array.from({ length: 500 },
      (_, index) => line(1000 + index, { description: 'Shop', posting_date: posted(index) }));
    id = ofA(...entries(() => '2026-12-11'));
    links().link(ALICE, target(id), entriesNow(id).map((entry_id, index) => ({
      entry_id, transaction_id: `t${index}`, owner_confirmed: true, reason: 'mine',
    })), {});
    stageA(id, ...entries((index) => (index < 250 ? '2026-12-12' : '2026-12-11')));
    found = review(id);
    const { active, next } = store.bankStatements.staged(ALICE, id);
    expect(next.entries).toHaveLength(500);
    const amounts = new Map(active.entries.map((entry) => [entry.entry_id, entry.billed_amount]));
    const byAmount = new Map(next.entries.map((entry) => [entry.billed_amount, entry.entry_id]));
    decisions = found.matches.filter((match) => match.reasons.length > 0)
      .map(({ link_id, entry_id }) => ({ link_id, entry_id: byAmount.get(amounts.get(entry_id)!)! }));
  });

  afterAll(() => {
    ({ dir, store, db } = own);
    tearDown();
  });

  it('500 entries, half of them changed', () => {
    expect(decisions).toHaveLength(250);
    expect(own.store.bankStatements.replacement.activate(ALICE, id, {
      token: found.token, expectedRevision: found.head.current_revision as number, reason: 'corrected bill', decisions, overlapIds: [],
    }, {})).toMatchObject({ kept: 250 });
  });
});

describe('the gaps that a fetch takes away', () => {
  const usd = (billed: number, day: string, posted: string): StatementEntry => line(billed, {
    description: `Coffee ${day}`, original_amount: 10000, original_currency: 'USD', transaction_date: day, posting_date: posted,
  });
  const early = (billed: number): StatementEntry => usd(billed, '2026-12-10', '2026-12-11');
  const late = (billed: number): StatementEntry => usd(billed, '2026-12-25', '2026-12-26');

  /** Two linked purchases of 100.00 USD, both settled at 3,495.00. */
  const bought = () => {
    const first = pay('m1', 10000, { currency: 'USD' });
    const second = pay('m2', 10000, { currency: 'USD', date: '2026-12-25' });
    const id = ofA(early(349500), late(349500));
    link(id, 0, first);
    link(id, 1, second);
    db.exec("UPDATE ledger_transactions SET settled_amount = 349500, settled_entry = 'e-old'");
    return id;
  };

  /** Each gap for the later payment only. */
  const GAPS: Array<[string, () => void]> = [
    ['not_caught_up', () => caughtUp(noon('2026-12-12'))],
    ['unread_messages', () => db.prepare('UPDATE ledger_sources SET unread_since = ?').run(noon('2026-12-23'))],
    ['failed_read', () => db.prepare("UPDATE ledger_messages SET reread_failed_at = 1 WHERE message_id = 'm2'").run()],
    ['deferred_read', () => db.prepare("UPDATE ledger_messages SET reread_due = 1 WHERE message_id = 'm2'").run()],
  ];

  const blocked = (id: string): unknown => (review(id).head.automatic as { blocked_by: string[] }).blocked_by;

  it.each(GAPS)('names %s of a changed, linked purchase', (code, change) => {
    const id = bought();
    stageA(id, early(349500), late(350000));
    change();
    expect(blocked(id)).toEqual([code]);
  });

  it.each(GAPS.slice(1))('names no %s of a purchase that is billed as before', (_code, change) => {
    const id = bought();
    stageA(id, early(350000), late(349500));
    change();
    expect(blocked(id)).toEqual([]);
  });
});

function activateAutomatically(id: string, more: More & { orderBasis?: 'printed' | 'owner' } = {}) {
  const found = review(id);
  return replacement().activateAutomatically(ALICE, id, {
    token: more.token ?? found.token, expectedRevision: more.revision ?? (found.head.current_revision as number),
    reason: more.reason ?? 'billed again', orderBasis: more.orderBasis ?? 'printed',
  }, more.key === undefined ? {} : { idempotencyKey: more.key, requestHash: more.key });
}

const abroadEntry = (billed: number, description: string, more: Partial<StatementEntry> = {}): StatementEntry =>
  line(billed, { description, original_amount: 10000, original_currency: 'USD', ...more });

describe('an automatic switch', () => {
  /** Two changed links, a kept one, a reference and a rejected pairing; the ids of the statement and the payments. */
  const everything = () => {
    const [first, second] = [pay('m1', 10000, { currency: 'USD' }), pay('m2', 10000, { currency: 'USD' })];
    const [kept, referred, rejected] = [pay('m3', 200), pay('m4', 400), pay('m5', 500)];
    const restated = line(400, { description: 'Pie', informational: true });
    const entries = (billed: number): StatementEntry[] => [
      abroadEntry(billed, 'Coffee'), abroadEntry(billed, 'Cake'), tea(), restated, line(500, { description: 'Plate' }),
    ];
    const id = ofA(...entries(349500));
    link(id, 0, first);
    link(id, 1, second);
    link(id, 2, kept);
    link(id, 3, referred);
    unlink(id, link(id, 4, rejected).link_id);
    stageA(id, ...entries(350000));
    return { id, first, second, kept, rejected };
  };

  it.each([
    'UPDATE ON ledger_statement_matches', 'INSERT ON ledger_statement_matches', 'UPDATE ON ledger_transactions',
    'DELETE ON ledger_decided_evidence', 'INSERT ON ledger_decided_evidence', 'INSERT ON ledger_adjustments',
    'UPDATE ON ledger_statements', 'INSERT ON ledger_idempotency',
  ])('is all or nothing: after a failure at %s', (event) => {
    const { id, first } = everything();
    const found = review(id);
    const same = { token: found.token, revision: found.head.current_revision as number, key: 'k-1' };
    db.exec(`CREATE TRIGGER fail BEFORE ${event} BEGIN SELECT RAISE(ABORT, 'injected'); END`);
    const before = dump();
    expect(() => activateAutomatically(id, same)).toThrow('injected');
    expect(dump()).toEqual(before);
    db.exec('DROP TRIGGER fail');
    expect(activateAutomatically(id, same)).toMatchObject({ kept: 4, settled: [{ transaction_id: first }, {}] });
  });

  it('keeps every link and reference, with what they replaced, and answers who was settled', () => {
    const { id, first, second, kept } = everything();
    db.exec('UPDATE ledger_statement_matches SET settlement_reversed = 0');
    const old = inState('active');
    const history = row(kept).adjustments;
    const answer = activateAutomatically(id);
    expect(answer).toMatchObject({ kept: 4, moved: [], dropped: [], overlaps_confirmed: [], order_basis: 'printed' });
    expect(answer.settled.map((one) => [one.transaction_id, one.base_amount])).toEqual([[first, '3500.00'], [second, '3500.00']]);
    const now = inState('active');
    expect(now.map(({ replaced, updated_at }) => [replaced, updated_at])).toEqual(old.map(({ replaced, updated_at }) => [replaced, updated_at]));
    expect(now.map(({ link_id }) => link_id)).not.toEqual(old.map(({ link_id }) => link_id));
    expect(row(kept).adjustments).toEqual(history);
    expect(row(kept).statement_links[0].link_id).not.toBe(old[2].link_id);
  });

  it('refuses in the order of the reasons', () => {
    const { id } = everything();
    const found = review(id);
    const revision = found.head.current_revision as number;
    const of = (more: More) => refusal(() => activateAutomatically(id, { token: found.token, revision, ...more })).reason;
    const off = new LedgerStore(path, { steps: FINISHED_SCHEMA, now: () => NOW, reconciliationWrites: false });
    expect(() => off.bankStatements.replacement.activateAutomatically(ALICE, 'no', {
      token: 't', expectedRevision: 1, reason: 'r', orderBasis: 'owner',
    }, {})).toThrow(expect.objectContaining({ details: { reason: 'writes_disabled' } }));
    off.close();
    expect(refusal(() => activateAutomatically('no', { token: 't', revision })).reason).toBe('not_found');
    expect(of({ revision: revision - 1, token: 'x' })).toBe('conflict');
    expect(of({ token: 'x' })).toBe('stale_token');
    db.prepare('UPDATE ledger_sources SET last_error = ?').run(JSON.stringify({ code: 'unavailable', message: 'down' }));
    expect(of({})).toBe('not_automatic');
    expect(refusal(() => activateAutomatically(id)).details).toEqual({ reason: 'not_automatic', blocked_by: ['refresh_failed'] });
  });

  it('refuses a draft and a statement without a staged version first', () => {
    const id = ofA(tea());
    expect(refusal(() => replacement().activateAutomatically(ALICE, id, {
      token: 't', expectedRevision: 1, reason: 'r', orderBasis: 'owner',
    }, {})).reason).toBe('nothing_staged');
    stage(id, bill([section(cardA, tea())], { page_count: 2 }));
    expect(refusal(() => replacement().activateAutomatically(ALICE, id, {
      token: 't', expectedRevision: 2, reason: 'r', orderBasis: 'owner',
    }, {})).reason).toBe('blocked');
  });

  it('carries a rejected pairing to the entry in its place only', () => {
    const payment = pay('m1', 10000, { currency: 'USD' });
    const entries = (billed: number): StatementEntry[] => [abroadEntry(billed, 'Coffee'), abroadEntry(billed, 'Cake')];
    const id = ofA(...entries(349500));
    unlink(id, link(id, 0, payment).link_id);
    stageA(id, ...entries(350000));
    activateAutomatically(id);
    const [coffeeNow] = entriesNow(id);
    expect(inState('rejected').filter((match) => match.link_id === null).map((match) => match.entry)).toEqual([coffeeNow]);
  });

  const usd = (billed: number, day: string, posted: string): StatementEntry =>
    abroadEntry(billed, `Coffee ${day}`, { transaction_date: day, posting_date: posted });
  const bought = () => {
    const first = pay('m1', 10000, { currency: 'USD' });
    const second = pay('m2', 10000, { currency: 'USD', date: '2026-12-25' });
    const id = ofA(usd(349500, '2026-12-10', '2026-12-11'), usd(349500, '2026-12-25', '2026-12-26'));
    link(id, 0, first);
    link(id, 1, second);
    db.exec("UPDATE ledger_transactions SET settled_amount = 349500, settled_entry = 'e-old'");
    return { id, first, second };
  };
  const GAPS: Array<[string, () => void]> = [
    ['not_caught_up', () => caughtUp(noon('2026-12-12'))],
    ['unread_messages', () => db.prepare('UPDATE ledger_sources SET unread_since = ?').run(noon('2026-12-23'))],
    ['failed_read', () => db.prepare("UPDATE ledger_messages SET reread_failed_at = 1 WHERE message_id = 'm2'").run()],
    ['deferred_read', () => db.prepare("UPDATE ledger_messages SET reread_due = 1 WHERE message_id = 'm2'").run()],
  ];

  it.each(GAPS)('refuses for %s, and the owner can still activate', (code, change) => {
    const { id, second } = bought();
    stageA(id, usd(349500, '2026-12-10', '2026-12-11'), usd(350000, '2026-12-25', '2026-12-26'));
    change();
    expect(refusal(() => activateAutomatically(id)).details).toEqual({ reason: 'not_automatic', blocked_by: [code] });
    expect(activate(id, { decisions: [drop(id, second)] })).toMatchObject({ dropped: [{ transaction_id: second }] });
  });

  it.each(GAPS.slice(1))('keeps the payment of an unchanged link with %s as it was', (_code, change) => {
    const { id, second } = bought();
    stageA(id, usd(350000, '2026-12-10', '2026-12-11'), usd(349500, '2026-12-25', '2026-12-26'));
    change();
    const before = row(second);
    activateAutomatically(id);
    expect(row(second)).toMatchObject({ base_amount: before.base_amount, revision: before.revision, adjustments: before.adjustments });
    expect(row(second).statement_links[0].link_id).not.toBe(before.statement_links[0].link_id);
  });
});

describe('an automatic switch of the longest bill', () => {
  let own: { dir: string; store: LedgerStore; db: Database.Database };
  let id: string;
  let found: Review;

  // Preparing takes longer than the switch, so it stands outside the test, on a ledger of its own.
  beforeAll(() => {
    setUp();
    own = { dir, store, db };
    const insert = db.prepare(`
      INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, account_identifier,
        merchant_code, state, base_amount)
      VALUES (?, ?, 1, ?, 1, ?, 'USD', 'out', '2026-12-10', 'x1111', 'Shop', 'unidentified', NULL)
    `);
    db.transaction(() => {
      for (let index = 0; index < 500; index += 1) insert.run(`t${index}`, ALICE, index + 1, 1000 + index);
    })();
    const entries = (billed: (index: number) => number) => Array.from({ length: 500 }, (_, index) => line(billed(index), {
      description: 'Shop', original_amount: 1000 + index, original_currency: 'USD',
    }));
    id = ofA(...entries((index) => 34000 + index));
    links().link(ALICE, target(id), entriesNow(id).map((entry_id, index) => ({
      entry_id, transaction_id: `t${index}`, owner_confirmed: true, reason: 'mine',
    })), {});
    stageA(id, ...entries((index) => 34000 + index + (index < 250 ? 100 : 0)));
    found = review(id);
  });

  afterAll(() => {
    ({ dir, store, db } = own);
    tearDown();
  });

  it('500 entries, half of them billed anew', () => {
    const answer = own.store.bankStatements.replacement.activateAutomatically(ALICE, id, {
      token: found.token, expectedRevision: found.head.current_revision as number, reason: 'billed again', orderBasis: 'printed',
    }, {});
    expect(answer.kept).toBe(500);
    expect(answer.settled).toHaveLength(250);
  });
});
