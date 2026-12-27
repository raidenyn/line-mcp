import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { LedgerError } from './errors';
import { LedgerStore } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';
import type { Statement, StatementEntry, StatementSection } from './statements';

const NOW = Date.parse('2027-01-10T05:00:00Z');
const ALICE = 'u-alice';
const BOB = 'u-bob';

let dir: string;
let path: string;
let store: LedgerStore;
let account: string;
let otherAccount: string;
let cardA: string;
let cardB: string;

function chat(chatId: string, name: string): string {
  store.addSource(ALICE, {
    provider: 'line', source_id: chatId, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-01-01',
  }, {});
  return store.addAccount(ALICE, { source_id: chatId, name, identifier: null }, {}).account.id;
}

const newCard = (name: string, identifier: string): string =>
  store.addCard(ALICE, { account_id: account, name, identifier }, {}).card.id;

const open = (options: { reconciliationWrites?: boolean } = {}): void => {
  store = new LedgerStore(path, { steps: FINISHED_SCHEMA, now: () => NOW, ...options });
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'staging-'));
  path = join(dir, 'bank.db');
  open();
  account = chat('c-1', 'Bank');
  otherAccount = chat('c-2', 'Other');
  cardA = newCard('A', 'x1111');
  cardB = newCard('B', 'x2222');
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const line = (amount: number, more: Partial<StatementEntry> = {}): StatementEntry => ({
  page: 1, transaction_date: '2026-12-10', transaction_time: null, posting_date: '2026-12-11', description: 'Starbucks Silom',
  direction: 'debit', billed_amount: amount, original_amount: null, original_currency: null, ...more,
});

const section = (card_id: string | null, ...entries: StatementEntry[]): StatementSection => ({
  card_id, opening_balance: 0, entries,
  closing_balance: entries.reduce((sum, e) => sum + (e.direction === 'debit' ? 1 : -1) * e.billed_amount, 0),
});

function bill(sections: StatementSection[], more: Partial<Statement> = {}): Statement {
  return {
    account_id: account, statement_date: '2027-01-05', currency: 'THB', bank_reference: null,
    period_from: '2026-12-06', period_to: '2027-01-05', period_basis: 'statement', page_count: 1, pages: [1],
    opening_balance: 0, closing_balance: sections.reduce((sum, s) => sum + s.closing_balance!, 0), sections, ...more,
  };
}

const billOfA = (amount: number, more: Partial<Statement> = {}): Statement => bill([section(cardA, line(amount))], more);
const statements = () => store.bankStatements;

function save(statement: Statement, statementId?: string): string {
  const preview = statements().preview(ALICE, statement, statementId);
  return statements().save(ALICE, statement, {
    validationToken: preview.validation_token!, statementId, expectedRevision: preview.current_revision ?? undefined,
  }, {}).statement_id;
}

function stage(statement: Statement, statementId: string, more: { revision?: number; token?: string } = {}) {
  // A call that names both needs no preview, which would refuse some of the submissions first.
  const preview = more.revision === undefined || more.token === undefined
    ? statements().preview(ALICE, statement, statementId) : undefined;
  return statements().stage(ALICE, statement, {
    statementId,
    expectedRevision: more.revision ?? preview!.current_revision!,
    validationToken: more.token ?? preview!.replacement?.validation_token ?? 'none',
  }, {});
}

const record = (id: string) => statements().page(ALICE, undefined, 100).statements.find((s) => s.statement_id === id)!;
const versionOf = (id: string, versionId?: string) =>
  statements().version(ALICE, id, statements().versionId(ALICE, id, versionId), 500);

function refused(call: () => unknown): LedgerError {
  try {
    call();
  } catch (error) {
    return error as LedgerError;
  }
  throw new Error('the call was not refused');
}
const reasonOf = (call: () => unknown): unknown => {
  const error = refused(call);
  return error.details?.reason ?? error.code;
};

describe('stages beside the version in force', () => {
  it('keeps the version in force and shows the staged one', () => {
    const id = save(billOfA(12000));
    const before = statements().current(ALICE, id);
    const staged = stage(billOfA(13000), id);
    expect(staged).toEqual({
      statement_id: id, revision: 2, reused: false, overlaps: [],
      staged: { version_id: staged.staged.version_id, version: 2, state: 'open', problems: [], created_at: NOW },
    });
    const after = statements().current(ALICE, id);
    expect({ ...after, record: { ...after.record, revision: 1, staged: undefined } })
      .toEqual({ ...before, record: { ...before.record, staged: undefined } });
    expect(record(id).staged).toEqual(staged.staged);
    expect(versionOf(id).entries.map((e) => e.billed_amount)).toEqual(['120.00']);
    expect(versionOf(id, staged.staged.version_id).entries.map((e) => e.billed_amount)).toEqual(['130.00']);
  });

  it('keeps a version with a problem as a draft, and the statement open', () => {
    const id = save(billOfA(12000));
    const staged = stage(billOfA(13000, { page_count: 2 }), id);
    expect(staged.staged).toMatchObject({ state: 'draft', problems: ['missing_pages'] });
    expect(record(id).state).toBe('open');
  });

  it('takes the place of an earlier staged version, and reuses the same content', () => {
    const id = save(billOfA(12000));
    const first = stage(billOfA(13000), id);
    const second = stage(billOfA(14000), id);
    expect(second.staged.version).toBe(3);
    expect(record(id).staged).toEqual(second.staged);
    expect(versionOf(id, first.staged.version_id).entries[0].billed_amount).toBe('130.00');
    expect(statements().preview(ALICE, billOfA(14000), id).replacement!.save_as).toBe('unchanged');
    expect(stage(billOfA(14000), id)).toMatchObject({ reused: true, revision: second.revision, staged: second.staged });
    expect(versionOf(id).versions).toHaveLength(3);
  });

  it('previews a replacement only for a changed open statement', () => {
    const fresh = statements().preview(ALICE, billOfA(12000));
    expect(fresh.replacement).toBeNull();
    const id = save(billOfA(12000));
    expect(statements().preview(ALICE, billOfA(12000), id).replacement).toBeNull();
    const changed = statements().preview(ALICE, billOfA(13000), id);
    expect(changed).toMatchObject({ save_as: null, validation_token: null });
    expect(changed.replacement).toEqual({ save_as: 'staged', validation_token: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const draft = save(bill([section(cardB, line(100))], { page_count: 2 }));
    expect(statements().preview(ALICE, bill([section(cardB, line(200))], { page_count: 2 }), draft).replacement).toBeNull();
  });

  it('names the statements that the staged version overlaps', () => {
    const id = save(billOfA(12000));
    const other = save(billOfA(500, { statement_date: '2026-12-05', period_from: '2026-11-06', period_to: '2026-12-05' }));
    const staged = stage(billOfA(13000, { period_from: '2026-11-30' }), id);
    expect(staged.overlaps).toEqual([other]);
  });
});

describe('refuses in order', () => {
  let id: string;
  beforeEach(() => {
    id = save(billOfA(12000));
  });
  const wrong = { revision: 9, token: 'x' };
  const another = () => save(billOfA(700, { statement_date: '2026-12-05', period_from: '2026-11-06', period_to: '2026-12-05' }));

  it('answers writes_disabled before anything of the submission', () => {
    store.close();
    open({ reconciliationWrites: false });
    expect(reasonOf(() => stage(billOfA(13000, { currency: 'USD' }), id, wrong))).toBe('writes_disabled');
  });

  it('answers the currency before the identity of another statement', () => {
    another();
    const statement = billOfA(13000, { currency: 'USD', statement_date: '2026-12-05' });
    expect(reasonOf(() => stage(statement, id, wrong))).toBe('billing_currency');
  });

  it('refuses another account and an unknown statement', () => {
    expect(refused(() => stage(billOfA(13000, { account_id: otherAccount }), id, wrong)).code).toBe('invalid_argument');
    expect(refused(() => statements().stage(ALICE, billOfA(13000), {
      statementId: 'nothing', expectedRevision: 1, validationToken: 'x',
    }, {})).code).toBe('not_found');
  });

  it('answers the identity of another statement before a draft', () => {
    another();
    const draft = save(bill([section(cardB, line(100))], { page_count: 2 }));
    const statement = billOfA(700, { statement_date: '2026-12-05' });
    expect(reasonOf(() => stage(statement, id, wrong))).toBe('statement_exists');
    expect(reasonOf(() => statements().stage(ALICE, statement, {
      statementId: draft, expectedRevision: 1, validationToken: 'x',
    }, {}))).toBe('statement_exists');
  });

  it('answers a draft before the content and the revision', () => {
    const draft = save(bill([section(cardB, line(100))], { page_count: 2 }));
    expect(reasonOf(() => stage(bill([section(cardB, line(100))], { page_count: 2 }), draft, wrong))).toBe('statement_draft');
  });

  it('answers the staged content as reused before another revision', () => {
    stage(billOfA(13000), id);
    expect(stage(billOfA(13000), id, wrong)).toMatchObject({ reused: true, revision: 2 });
  });

  it('answers the content in force before another revision', () => {
    expect(reasonOf(() => stage(billOfA(12000), id, wrong))).toBe('statement_unchanged');
  });

  it('answers another revision before another token', () => {
    const error = refused(() => stage(billOfA(13000), id, wrong));
    expect([error.code, error.details]).toEqual(['conflict', { current_revision: 1 }]);
  });

  it('answers another token after a statement that overlaps was saved, and stores nothing', () => {
    const token = statements().preview(ALICE, billOfA(13000, { period_from: '2026-11-30' }), id).replacement!.validation_token;
    another();
    expect(reasonOf(() => stage(billOfA(13000, { period_from: '2026-11-30' }), id, { token }))).toBe('stale_token');
    expect(record(id)).toMatchObject({ revision: 1 });
    expect(record(id).staged).toBeUndefined();
  });

  it('keeps a save token apart from the replacement token', () => {
    const token = statements().preview(ALICE, billOfA(12000), id).validation_token!;
    expect(reasonOf(() => stage(billOfA(13000), id, { token }))).toBe('stale_token');
  });

  it('keeps the save of an open statement refused', () => {
    const error = refused(() => statements().save(ALICE, billOfA(13000), {
      statementId: id, expectedRevision: 1, validationToken: 'x',
    }, {}));
    expect(error.details).toEqual({ reason: 'statement_open', statement_id: id });
    expect(error.action).toContain('stage');
    expect(error.action).toContain('delete');
  });

  it('keeps the identity of the staged version apart until it is in force', () => {
    another();
    expect(reasonOf(() => stage(billOfA(13000, { statement_date: '2026-12-05' }), id))).toBe('statement_exists');
    stage(billOfA(13000, { statement_date: '2027-01-06' }), id);
    expect(record(id)).toMatchObject({ statement_date: '2027-01-05' });
  });
});

describe('discards', () => {
  const discard = (id: string, versionId: string, revision: number) =>
    statements().discard(ALICE, { statementId: id, versionId, expectedRevision: revision }, {});

  it('takes the staged version away and keeps it readable', () => {
    const id = save(billOfA(12000));
    const staged = stage(billOfA(13000), id);
    expect(discard(id, staged.staged.version_id, 2)).toEqual({ statement_id: id, discarded: staged.staged.version_id, revision: 3 });
    expect(record(id).staged).toBeUndefined();
    expect(versionOf(id).entries[0].billed_amount).toBe('120.00');
    expect(versionOf(id, staged.staged.version_id).entries[0].billed_amount).toBe('130.00');
    expect(reasonOf(() => discard(id, staged.staged.version_id, 3))).toBe('nothing_staged');
    expect(stage(billOfA(14000), id).staged.version).toBe(3);
  });

  it('refuses another version, a stale revision and an unknown statement', () => {
    const id = save(billOfA(12000));
    const first = stage(billOfA(13000), id);
    const second = stage(billOfA(14000), id);
    expect(reasonOf(() => discard(id, first.staged.version_id, 3))).toBe('nothing_staged');
    expect(record(id).staged).toEqual(second.staged);
    expect(refused(() => discard(id, first.staged.version_id, 2)).details).toEqual({ current_revision: 3 });
    expect(refused(() => discard('nothing', first.staged.version_id, 3)).code).toBe('not_found');
    expect(refused(() => statements().discard(BOB, {
      statementId: id, versionId: second.staged.version_id, expectedRevision: 3,
    }, {})).code).not.toBeUndefined();
  });

  it('is refused while the writes are off', () => {
    const id = save(billOfA(12000));
    const staged = stage(billOfA(13000), id);
    store.close();
    open({ reconciliationWrites: false });
    expect(reasonOf(() => discard(id, staged.staged.version_id, 2))).toBe('writes_disabled');
  });

  it('counts and removes every version with the statement', () => {
    const id = save(billOfA(12000));
    stage(billOfA(13000), id);
    stage(billOfA(14000), id);
    const plan = statements().planDeletion(ALICE, id);
    expect(plan.would_delete).toMatchObject({ versions: 3, entries: 3 });
    expect(statements().delete(ALICE, id, { token: plan.confirm_token, expectedRevision: 3 }, {}))
      .toMatchObject({ versions: 3, entries: 3 });
  });
});

describe('keeps the numbers of a draft', () => {
  it('saves a draft twice as the versions 1 and 2', () => {
    const id = save(billOfA(12000, { page_count: 2 }));
    save(billOfA(13000, { page_count: 2 }), id);
    expect(versionOf(id).versions.map((v) => v.version)).toEqual([1, 2]);
  });
});
