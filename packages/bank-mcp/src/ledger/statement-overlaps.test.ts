import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';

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
let cardA: string;

const open = (options: { reconciliationWrites?: boolean } = {}): void => {
  store = new LedgerStore(path, { steps: FINISHED_SCHEMA, now: () => NOW, ...options });
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'overlaps-'));
  path = join(dir, 'bank.db');
  open();
  store.addSource(ALICE, {
    provider: 'line', source_id: 'c-1', base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-01-01',
  }, {});
  account = store.addAccount(ALICE, { source_id: 'c-1', name: 'Bank', identifier: null }, {}).account.id;
  cardA = store.addCard(ALICE, { account_id: account, name: 'A', identifier: 'x1111' }, {}).card.id;
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const line = (amount: number): StatementEntry => ({
  page: 1, transaction_date: '2026-12-06', transaction_time: null, posting_date: '2026-12-06', description: 'Starbucks Silom',
  direction: 'debit', billed_amount: amount, original_amount: null, original_currency: null,
});

const section = (...entries: StatementEntry[]): StatementSection => ({
  card_id: cardA, opening_balance: 0, entries, closing_balance: entries.reduce((sum, e) => sum + e.billed_amount, 0),
});

function bill(statementDate: string, from: string, more: Partial<Statement> = {}, amount = 100): Statement {
  return {
    account_id: account, statement_date: statementDate, currency: 'THB', bank_reference: null,
    period_from: from, period_to: statementDate, period_basis: 'statement', page_count: 1, pages: [1],
    opening_balance: 0, closing_balance: amount, sections: [section(line(amount))], ...more,
  };
}
const january = (more: Partial<Statement> = {}): Statement => bill('2027-01-05', '2026-12-06', more);
const december = (more: Partial<Statement> = {}): Statement => bill('2026-12-06', '2026-11-06', more);
const statements = () => store.bankStatements;

function save(statement: Statement, statementId?: string): string {
  const preview = statements().preview(ALICE, statement, statementId);
  return statements().save(ALICE, statement, {
    validationToken: preview.validation_token!, statementId, expectedRevision: preview.current_revision ?? undefined,
  }, {}).statement_id;
}

const record = (id: string) => statements().page(ALICE, undefined, 100).statements.find((s) => s.statement_id === id)!;
const tokenOf = (id: string): string => statements().comparison.compare(ALICE, id).token;
const confirm = (id: string, ids: string[], more: { token?: string; reason?: string; owner?: string } = {}) =>
  statements().overlapReviews.confirm(
    more.owner ?? ALICE, { statementId: id, token: more.token ?? tokenOf(id) },
    { ids, reason: more.reason ?? 'two bills' }, {},
  );

function sqlRows(): Array<{ reason: string }> {
  const db = new Database(path);
  try {
    return db.prepare('SELECT * FROM ledger_statement_overlap_reviews').all() as Array<{ reason: string }>;
  } finally {
    db.close();
  }
}

function refused(call: () => unknown): LedgerError {
  try {
    call();
  } catch (error) {
    return error as LedgerError;
  }
  throw new Error('the call was not refused');
}
const flags = (id: string) => record(id).overlaps.map((o) => [o.statement_id, o.reviewed ?? false]);

describe('confirms an overlap', () => {
  it('records the yes for both statements and lets both act', () => {
    const a = save(january());
    const b = save(december());
    expect(record(a).automatic_actions).toEqual({ allowed: false, blocked_by: ['overlap'] });
    expect(confirm(a, [b])).toEqual({
      statement_id: a, confirmed: [b], automatic_actions: { allowed: true, blocked_by: [] },
    });
    for (const [one, other] of [[a, b], [b, a]]) {
      expect(flags(one)).toEqual([[other, true]]);
      expect(record(one).automatic_actions).toEqual({ allowed: true, blocked_by: [] });
      expect(statements().blockedBy(ALICE, one)).toEqual([]);
      expect((statements().comparison.compare(ALICE, one).head.automatic_actions as { blocked_by: string[] }).blocked_by).not.toContain('overlap');
    }
  });

  it('changes the comparison token of both, and takes a new reason', () => {
    const a = save(january());
    const b = save(december());
    const before = [tokenOf(a), tokenOf(b)];
    confirm(a, [b]);
    expect(tokenOf(a)).not.toBe(before[0]);
    expect(tokenOf(b)).not.toBe(before[1]);
    confirm(b, [a], { reason: 'checked again' });
    expect(sqlRows().map((r) => r.reason)).toEqual(['checked again']);
    expect(record(a).revision).toBe(1);
  });

  it('refuses a comparison of before the other one changed', () => {
    const a = save(january());
    const b = save(december({ page_count: 2 }));
    const token = tokenOf(a);
    save(december({ page_count: 2, bank_reference: null, opening_balance: 0, closing_balance: 100 }), b);
    save(bill('2026-12-06', '2026-11-06', { page_count: 2 }, 200), b);
    expect(refused(() => confirm(a, [b], { token })).details).toEqual({ reason: 'stale_comparison' });
    expect(flags(a)).toEqual([[b, false]]);
  });

  it('refuses an id that does not overlap, is unknown or of another owner', () => {
    const a = save(january());
    save(december());
    const apart = save(bill('2026-11-01', '2026-10-01'));
    for (const id of [apart, 'nothing']) {
      const error = refused(() => confirm(a, [id]));
      expect([error.code, error.details]).toEqual(['not_found', { field: 'overlap_ids[0]' }]);
    }
    expect(sqlRows()).toEqual([]);
    expect(refused(() => confirm(a, [apart], { owner: BOB, token: tokenOf(a) })).code).not.toBeUndefined();
  });

  it('is refused while the writes are off', () => {
    const a = save(january());
    const b = save(december());
    const token = tokenOf(a);
    store.close();
    open({ reconciliationWrites: false });
    expect(refused(() => confirm(a, [b], { token })).details).toEqual({ reason: 'writes_disabled' });
    expect(sqlRows()).toEqual([]);
  });
});

describe('holds only for the coverage it was given for', () => {
  it('ends with another period and comes back with it', () => {
    const a = save(january());
    const b = save(december({ page_count: 2 }));
    confirm(a, [b]);
    save(bill('2026-12-06', '2026-11-20', { page_count: 2 }), b);
    expect(flags(a)).toEqual([[b, false]]);
    expect(record(a).automatic_actions.blocked_by).toEqual(['overlap']);
    save(december({ page_count: 2 }), b);
    expect(flags(a)).toEqual([[b, true]]);
  });

  it('keeps with other entries', () => {
    const a = save(january());
    const b = save(december({ page_count: 2 }));
    confirm(a, [b]);
    save(bill('2026-12-06', '2026-11-06', { page_count: 2 }, 200), b);
    expect(flags(a)).toEqual([[b, true]]);
  });

  it('frees each pair by itself', () => {
    const a = save(january());
    const b = save(december());
    const c = save(bill('2026-12-07', '2026-12-01'));
    confirm(a, [b]);
    expect(flags(a)).toEqual(expect.arrayContaining([[b, true], [c, false]]));
    expect(record(a).automatic_actions.blocked_by).toEqual(['overlap']);
  });

  it('is counted by a preview of the coverage it was given for', () => {
    const a = save(january());
    const b = save(december());
    confirm(a, [b]);
    const preview = statements().preview(ALICE, january());
    expect(preview.overlaps).toMatchObject([{ statement_id: b, reviewed: true }]);
    expect(preview.automatic_actions).toEqual({ allowed: true, blocked_by: [] });
    expect(statements().preview(ALICE, january({ period_from: '2026-12-01' }), a).automatic_actions.blocked_by)
      .toEqual(['overlap']);
  });

  it('leaves no confirmation of a deleted statement', () => {
    const a = save(january());
    const b = save(december());
    confirm(a, [b]);
    const plan = statements().planDeletion(ALICE, b);
    statements().delete(ALICE, b, { token: plan.confirm_token, expectedRevision: plan.current_revision }, {});
    expect(sqlRows()).toEqual([]);
    expect(record(a)).toMatchObject({ overlaps: [], automatic_actions: { allowed: true, blocked_by: [] } });
  });
});
