import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';

import { LedgerStore } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';
import type { Statement, StatementEntry } from './statements';

const NOW = Date.parse('2027-01-10T05:00:00Z');
const ALICE = 'u-alice';
const BOB = 'u-bob';

let dir: string;
let path: string;
let store: LedgerStore;

/** A chat of an owner with an account and a card; their ids. */
function chat(owner: string, chatId: string): { account: string; card: string } {
  store.addSource(owner, {
    provider: 'line', source_id: chatId, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-01-01',
  }, {});
  const account = store.addAccount(owner, { source_id: chatId, name: 'Bank', identifier: null }, {}).account.id;
  const card = store.addCard(owner, { account_id: account, name: 'A', identifier: 'x1111' }, {}).card.id;
  return { account, card };
}

let alice: { account: string; card: string };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'replay-'));
  path = join(dir, 'bank.db');
  store = new LedgerStore(path, { steps: FINISHED_SCHEMA, now: () => NOW });
  alice = chat(ALICE, 'c-1');
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const line = (amount: number, page: number): StatementEntry => ({
  page, transaction_date: '2026-12-10', transaction_time: null, posting_date: '2026-12-11', description: 'Starbucks Silom',
  direction: 'debit', billed_amount: amount, original_amount: null, original_currency: null,
});

function bill(amount: number, pages = 1, of = alice, more: Partial<Statement> = {}): Statement {
  return {
    account_id: of.account, statement_date: '2027-01-05', currency: 'THB', bank_reference: null,
    period_from: '2026-12-06', period_to: '2027-01-05', period_basis: 'statement',
    page_count: pages, pages: Array.from({ length: pages }, (_, at) => at + 1), opening_balance: 0, closing_balance: amount,
    sections: [{ card_id: of.card, opening_balance: 0, closing_balance: amount, entries: [line(amount, pages)] }], ...more,
  };
}

const statements = () => store.bankStatements;

function save(statement: Statement, statementId?: string, owner = ALICE): string {
  const preview = statements().preview(owner, statement, statementId);
  return statements().save(owner, statement, {
    validationToken: preview.validation_token!, statementId, expectedRevision: preview.current_revision ?? undefined,
  }, {}).statement_id;
}

function stage(id: string, statement: Statement): string {
  const preview = statements().preview(ALICE, statement, id);
  return statements().stage(ALICE, statement, {
    statementId: id, expectedRevision: preview.current_revision!, validationToken: preview.replacement!.validation_token,
  }, {}).staged.version_id;
}

function discard(id: string, versionId: string): void {
  const revision = statements().current(ALICE, id).record.revision;
  statements().discard(ALICE, { statementId: id, versionId, expectedRevision: revision }, {});
}

function putInForce(id: string): void {
  const found = statements().replacement.review(ALICE, id);
  statements().replacement.activate(ALICE, id, {
    token: found.token, expectedRevision: found.head.current_revision as number, reason: 'r', decisions: [], overlapIds: [],
  }, {});
}

const replay = (id: string): boolean => statements().staged(ALICE, id).replay;

const sql = (text: string): void => {
  const db = new Database(path);
  db.prepare(text).run();
  db.close();
};

/** A bill of 100.00 that a bill of 200.00 replaced; its statement id. */
function replaced(): string {
  const id = save(bill(10000));
  stage(id, bill(20000));
  putInForce(id);
  return id;
}

describe('a stale replay', () => {
  it('is the older bill sent again, also with other pages', () => {
    const id = replaced();
    stage(id, bill(10000));
    expect(replay(id)).toBe(true);
    stage(id, bill(10000, 2));
    expect(replay(id)).toBe(true);
  });

  it('is none for a bill that was staged and discarded', () => {
    const id = save(bill(10000));
    discard(id, stage(id, bill(30000)));
    stage(id, bill(20000));
    putInForce(id);
    stage(id, bill(30000));
    expect(replay(id)).toBe(false);
  });

  it('is none for a bill that another one took the place of', () => {
    const id = save(bill(10000));
    stage(id, bill(30000));
    stage(id, bill(20000));
    putInForce(id);
    stage(id, bill(30000));
    expect(replay(id)).toBe(false);
  });

  it('counts a version below the one in force whose past is unknown', () => {
    const id = save(bill(10000));
    discard(id, stage(id, bill(30000)));
    stage(id, bill(20000));
    putInForce(id);
    sql('UPDATE ledger_statement_versions SET discarded = 0');
    stage(id, bill(30000));
    expect(replay(id)).toBe(true);
  });

  it('counts a draft that was saved and corrected', () => {
    const id = save(bill(10000, 1, alice, { page_count: 2 }));
    save(bill(20000), id);
    stage(id, bill(10000));
    expect(replay(id)).toBe(true);
  });

  it('is none for other pages of the version in force alone', () => {
    const id = save(bill(10000));
    stage(id, bill(10000, 2));
    expect(replay(id)).toBe(false);
  });

  it('is none for a version above the one in force, also without the mark', () => {
    const id = save(bill(10000));
    discard(id, stage(id, bill(30000)));
    sql('UPDATE ledger_statement_versions SET discarded = 0');
    stage(id, bill(30000, 2));
    expect(replay(id)).toBe(false);
  });

  it('does not count the version of another owner', () => {
    const bob = chat(BOB, 'c-2');
    save(bill(30000, 1, bob), undefined, BOB);
    const id = replaced();
    stage(id, bill(30000));
    expect(replay(id)).toBe(false);
  });
});
