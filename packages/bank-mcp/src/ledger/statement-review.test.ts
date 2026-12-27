import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';

import { LedgerError } from './errors';
import { type IngestOutcome, type LedgerSource, LedgerStore, type RateAnswer } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';
import type { Statement, StatementEntry, StatementSection } from './statements';
import type { Review, ReviewItem } from './statement-replacement';

const NOW = Date.parse('2027-01-10T05:00:00Z');
const ALICE = 'u-alice';
const BOB = 'u-bob';
const ZONE = 'Asia/Bangkok';

let dir: string;
let path: string;
let store: LedgerStore;
let db: Database.Database;
let source: LedgerSource;
let account: string;
let cardA: string;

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

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'review-'));
  path = join(dir, 'bank.db');
  store = new LedgerStore(path, { steps: FINISHED_SCHEMA, now: () => NOW });
  db = new Database(path);
  source = chat(ALICE, 'c-1');
  account = newAccount(ALICE, 'c-1', 'Bank');
  cardA = newCard(ALICE, account, 'A', 'x1111');
  newCard(ALICE, account, 'B', 'x2222');
  caughtUp(NOW);
});

afterEach(() => {
  db.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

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
  ({ card_id, opening_balance: 0, closing_balance: entries.reduce((sum, e) => sum + (e.direction === 'debit' ? 1 : -1) * e.billed_amount, 0), entries });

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

/** The message of a transaction, read again with other facts. */
function readAgain(id: string, change: Partial<Record<'amount' | 'date' | 'account_identifier' | 'merchant_code', string | number>>): void {
  const record = db.prepare('SELECT id, message_id, created_at_ms, text FROM ledger_messages WHERE transaction_id = ?').get(id) as {
    id: number; message_id: string; created_at_ms: number; text: string;
  };
  const facts = { amount: 12000, currency: 'THB', direction: 'out', date: '2026-12-10', occurred_at: null, account_identifier: 'x1111', merchant_code: 'Starbucks', ...change };
  store.publishRefresh(ALICE, [], [{
    source, message: { id: record.message_id, createdAtMs: record.created_at_ms, text: record.text, imported: false },
    record: record.id, possibleDuplicates: [],
    result: { facts: facts as never, account: { amount: null, currency: null, balance: null }, reversal: false },
  }], [], [], [source]);
}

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

/** Each item as its kind, the description and posting day of its entry, and its reasons. */
const shown = (found: readonly ReviewItem[]): unknown[] => found.map((item) => [
  item.kind, item.entry.description, item.entry.posting_date, ...('reasons' in item ? [item.reasons] : []),
]);
const matchItems = (id: string) => review(id).items.filter((item) => 'link_id' in item);
const candidatesOf = (id: string) => matchItems(id).map((item) => item.candidates.map((entry) => entry.posting_date));
const head = (id: string) => review(id).head as { links: { kept: number; to_review: number }; overlaps: object[] };

const tables = (): unknown[] => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ledger%' ORDER BY name")
  .pluck().all() as string[]).map((name) => db.prepare(`SELECT * FROM ${name}`).all());

const reasonOf = (call: () => unknown): unknown => {
  try {
    call();
  } catch (error) {
    return (error as LedgerError).details?.reason ?? (error as LedgerError).code;
  }
  throw new Error('the call was not refused');
};

const coffee = (more: Partial<StatementEntry> = {}): StatementEntry => line(100, { description: 'Coffee', ...more });
const tea = (more: Partial<StatementEntry> = {}): StatementEntry => line(200, { description: 'Tea', ...more });
const cake = (more: Partial<StatementEntry> = {}): StatementEntry => line(300, { description: 'Cake', ...more });
const pie = (more: Partial<StatementEntry> = {}): StatementEntry => line(400, { description: 'Pie', ...more });

/** A bill with a linked coffee; the alert has its amount. */
function linkedCoffee(): { id: string; transaction: string; linkId: string } {
  const transaction = pay('m1', 100);
  const id = ofA(coffee());
  return { id, transaction, linkId: link(id, 0, transaction).link_id };
}

describe('unchanged entries of two versions', () => {
  it('keeps every link whatever the order and the pages are', () => {
    const [first, second] = [pay('m1', 100), pay('m2', 200)];
    const id = ofA(coffee(), tea());
    link(id, 0, first);
    link(id, 1, second);
    stage(id, bill([section(cardA, tea({ page: 2 }), coffee({ page: 2 }))], { page_count: 2, pages: [1, 2] }));
    expect(head(id)).toMatchObject({ changes: { unchanged: 2, removed: 0, added: 0 }, links: { kept: 2, to_review: 0 } });
    expect(review(id).items).toEqual([]);
  });

  it('asks about a link when the number of equal entries differs', () => {
    const transaction = pay('m1', 100);
    const id = ofA(coffee(), coffee());
    link(id, 0, transaction);
    stageA(id, coffee(), coffee(), coffee());
    expect(head(id)).toMatchObject({ links: { kept: 0, to_review: 1 } });
    expect(matchItems(id)[0]).toMatchObject({ reasons: ['entries_alike'], candidates_total: 3 });
  });
});

describe('review of a staged version', () => {
  const staged = (): { id: string; ids: string[] } => {
    const ids = [pay('m1', 100), pay('m2', 200), pay('m3', 300)];
    const id = ofA(coffee(), tea(), cake(), pie());
    ids.forEach((transaction, index) => link(id, index, transaction));
    stageA(id, coffee(), tea({ posting_date: '2026-12-12' }), line(500, { description: 'New' }));
    return { id, ids };
  };

  it('has the links to decide, the lines that disappear and the new ones', () => {
    const { id, ids } = staged();
    const found = review(id);
    expect(found.head).toMatchObject({ changes: { unchanged: 1, removed: 3, added: 2 }, links: { kept: 1, to_review: 2 } });
    expect(shown(found.items)).toEqual([
      ['link', 'Tea', '2026-12-11', ['entry_changed']], ['link', 'Cake', '2026-12-11', ['entry_changed']],
      ['entry_removed', 'Pie', '2026-12-11'], ['entry_added', 'Tea', '2026-12-12'], ['entry_added', 'New', '2026-12-11'],
    ]);
    expect(found.items[0]).toMatchObject({
      transaction: { id: ids[1], amount: 200 }, added_from_statement: false, candidates_total: 1,
    });
    expect(candidatesOf(id)).toEqual([['2026-12-12'], []]);
  });

  it('changes nothing by looking', () => {
    const { id } = staged();
    const before = tables();
    review(id);
    expect(tables()).toEqual(before);
  });

  it('says that a transaction added from a statement stays counted', () => {
    const { id, ids } = staged();
    setTransaction(ids[1], "origin = 'statement'");
    expect(matchItems(id).map((item) => item.added_from_statement)).toEqual([true, false]);
    setTransaction(ids[1], 'hidden = 1');
    expect(matchItems(id)[0].added_from_statement).toBe(false);
  });

  it('shows ten candidates of eleven, and no entry of a kept link', () => {
    const { id } = linkedCoffee();
    const days = Array.from({ length: 11 }, (_, i) => `2026-12-${String(12 + i).padStart(2, '0')}`);
    stageA(id, ...days.map((posting_date) => coffee({ posting_date })));
    const [item] = matchItems(id);
    expect([item.candidates.length, item.candidates_total]).toEqual([10, 11]);
  });

  it('leaves the entry of a kept link out of the candidates', () => {
    const [first, second] = [pay('m1', 100), pay('m2', 100)];
    const id = ofA(coffee(), coffee({ posting_date: '2026-12-12' }));
    link(id, 0, first);
    link(id, 1, second);
    stageA(id, coffee(), coffee({ posting_date: '2026-12-13' }));
    expect(candidatesOf(id)).toEqual([['2026-12-13']]);
  });

  it('asks about a reference only for its entry, and offers informational entries', () => {
    const transaction = pay('m1', 100);
    const restated = coffee({ informational: true });
    const id = save(bill([{ card_id: cardA, opening_balance: 0, closing_balance: 0, entries: [restated] }]));
    link(id, 0, transaction);
    stageA(id, coffee());
    expect(matchItems(id)).toMatchObject([{ kind: 'reference', reasons: ['entry_changed'], candidates: [] }]);
    expect(head(id)).toMatchObject({ links: { kept: 0, to_review: 1 } });
  });

  it('takes a match without a link id as no link', () => {
    const transaction = pay('m1', 100);
    const id = ofA(coffee());
    db.prepare(`INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at)
      VALUES (?, ?, ?, 'active', 1, 1)`).run(ALICE, entryId(id), transaction);
    stageA(id, tea());
    expect(head(id)).toMatchObject({ links: { kept: 0, to_review: 0 } });
    expect(shown(review(id).items)).toEqual([['entry_removed', 'Coffee', '2026-12-11'], ['entry_added', 'Tea', '2026-12-11']]);
  });
});

describe('summary of a review', () => {
  it('has both versions and a token of a corrected period', () => {
    const id = ofA(coffee());
    stage(id, bill([section(cardA, coffee(), tea())], { period_from: '2026-12-07' }));
    const found = review(id);
    expect(found.head).toMatchObject({
      statement_id: id, current_revision: 2,
      active: { version: 1, state: 'open', period_from: '2026-12-06', entries: 1, cards: [{ id: cardA, name: 'A' }] },
      staged: { version: 2, state: 'open', problems: [], period_from: '2026-12-07', entries: 2 },
      changes: { unchanged: 1, removed: 0, added: 1 }, overlaps: [], blocked_by: [],
    });
    expect(found.token).toMatch(/^[0-9a-f]{64}$/);
    expect(found.blocked_by).toEqual([]);
  });

  it('is blocked while the staged version is a draft', () => {
    const id = ofA(coffee());
    stage(id, bill([section(cardA, coffee(), tea())], { page_count: 2 }));
    expect(review(id)).toMatchObject({ blocked_by: ['draft'], head: { staged: { state: 'draft' }, blocked_by: ['draft'] } });
  });

  it('names the overlaps of the staged version and whether one is confirmed', () => {
    const id = ofA(coffee());
    const other = save(bill([section(cardA, tea({ transaction_date: '2026-11-20', posting_date: '2026-11-21' }))],
      { statement_date: '2026-12-05', period_from: '2026-11-06', period_to: '2026-12-05' }));
    stage(id, bill([section(cardA, coffee(), cake())], { period_from: '2026-12-05' }));
    expect(head(id).overlaps).toMatchObject([{ statement_id: other }]);
    expect(head(id).overlaps[0]).not.toHaveProperty('reviewed');
  });
});

describe('links that need the owner', () => {
  it('asks when the message is read anew with another amount', () => {
    const { id, transaction } = linkedCoffee();
    stageA(id, coffee(), tea());
    expect(head(id).links).toEqual({ kept: 1, to_review: 0 });
    readAgain(transaction, { amount: 999 });
    expect(head(id).links).toEqual({ kept: 0, to_review: 1 });
    expect(matchItems(id)[0].reasons).toEqual(['evidence_changed']);
  });

  it('names both reasons', () => {
    const { id, transaction } = linkedCoffee();
    stageA(id, coffee({ posting_date: '2026-12-12' }));
    readAgain(transaction, { amount: 999 });
    expect(matchItems(id)[0].reasons).toEqual(['entry_changed', 'evidence_changed']);
  });
});

describe('the token of a review', () => {
  const setup = () => {
    const linked = linkedCoffee();
    const second = pay('m2', 200);
    stageA(linked.id, coffee(), tea());
    return { ...linked, second };
  };
  type Setup = ReturnType<typeof setup>;

  it.each<[string, (s: Setup) => unknown]>([
    ['a link', ({ id, second }) => {
      db.prepare(`INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at, link_id, replaced)
        SELECT owner, entry, ?, 'reference', 1, 1, 'r-1', NULL FROM ledger_statement_matches WHERE link_id IS NOT NULL LIMIT 1`).run(second);
      return id;
    }],
    ['an unlink', ({ id, linkId }) => unlink(id, linkId)],
    ['a new read of a linked transaction', ({ transaction }) => readAgain(transaction, { amount: 999 })],
    ['a hide of a linked transaction', ({ transaction }) => {
      // Only an added payment can be hidden.
      setTransaction(transaction, "origin = 'statement'");
      store.adjustTransactions(ALICE, [{
        operation: 'hide', transaction_id: transaction, target: null,
        expected_revision: db.prepare('SELECT revision FROM ledger_transactions WHERE id = ?').pluck().get(transaction) as number, reason: 'no', evidence: 'e',
      }], {});
    }],
    ['a duplicate mark of a linked transaction', ({ transaction, second }) =>
      store.classify(ALICE, { duplicates: [{ transaction_id: transaction, duplicate_of: second }] }, {})],
    ['a rejected pairing', ({ id, second }) => {
      db.prepare(`INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at)
        VALUES (?, ?, ?, 'rejected', 1, 1)`).run(ALICE, entryId(id), second);
    }],
    ['another staged version', ({ id }) => stageA(id, coffee(), cake())],
    ['a saved overlap', () => save(bill([section(cardA, pie({ transaction_date: '2026-12-06', posting_date: '2026-12-06' }))],
      { statement_date: '2026-12-06', period_from: '2026-11-07', period_to: '2026-12-06' }))],
  ])('changes after %s', (_name, change) => {
    const found = setup();
    const before = review(found.id).token;
    change(found);
    expect(review(found.id).token).not.toBe(before);
    expect(reasonOf(() => store.bankStatements.replacement.requireCurrent(ALICE, found.id, before))).toBe('stale_token');
  });

  it('changes when an overlap is confirmed', () => {
    const { id } = setup();
    const other = save(bill([section(cardA, pie({ transaction_date: '2026-12-06', posting_date: '2026-12-06' }))],
      { statement_date: '2026-12-06', period_from: '2026-11-07', period_to: '2026-12-06' }));
    const before = review(id).token;
    store.bankStatements.overlapReviews.confirm(ALICE, target(id), { ids: [other], reason: 'two bills' }, {});
    expect(review(id).token).not.toBe(before);
    expect(head(id).overlaps).toMatchObject([{ statement_id: other, reviewed: true }]);
  });

  it('keeps after what no link covers', () => {
    const { id, transaction } = setup();
    const before = review(id).token;
    pay('m3', 777);
    store.addCategory(ALICE, 'Food', {});
    store.classify(ALICE, {
      answers: [{ transaction_id: transaction, category: 'Food' }], comments: [{ transaction_id: transaction, text: 'lunch' }],
    }, {});
    store.close();
    store = new LedgerStore(path, { steps: FINISHED_SCHEMA, now: () => NOW });
    expect(review(id).token).toBe(before);
    expect(() => store.bankStatements.replacement.requireCurrent(ALICE, id, before)).not.toThrow();
  });
});

describe('a review that cannot be made', () => {
  it('has nothing staged', () => {
    expect(reasonOf(() => review(ofA(coffee())))).toBe('nothing_staged');
  });

  it('of an unknown statement or one of another owner is not found', () => {
    const id = ofA(coffee());
    stageA(id, coffee(), tea());
    expect(reasonOf(() => review('nobody'))).toBe('not_found');
    chat(BOB, 'c-2');
    expect(reasonOf(() => store.bankStatements.replacement.review(BOB, id))).toBe('not_found');
  });
});
