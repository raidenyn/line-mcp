import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';

import { type IngestOutcome, type LedgerSource, LedgerStore } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';
import type { Adjustment } from './adjustments';
import type { Statement, StatementEntry } from './statements';

const NOW = Date.parse('2027-01-10T05:00:00Z');
const ALICE = 'u-alice';
const NOON = Date.parse('2026-12-10T12:00:00+07:00');

let dir: string;
let store: LedgerStore;
let source: LedgerSource;

/** 5,000 purchases in dollars, each of its own amount; the first 500 are on a bill in baht and linked to it. */
let settling: Adjustment[];

const amounts = Array.from({ length: 5000 }, (_, index) => 1000 + index);

const purchase = (amount: number): IngestOutcome => ({
  source, message: { id: `n${amount}`, createdAtMs: NOON, text: `PAY ${amount}`, imported: false }, record: null, possibleDuplicates: [],
  result: {
    facts: {
      amount, currency: 'USD', direction: 'out', date: '2026-12-10', occurred_at: null,
      account_identifier: 'x1111', merchant_code: 'Starbucks',
    },
    account: { amount: null, currency: null, balance: null }, reversal: false,
  },
});

const line = (amount: number): StatementEntry => ({
  page: 1, transaction_date: '2026-12-10', transaction_time: null, posting_date: '2026-12-11', description: 'Starbucks Silom',
  direction: 'debit', billed_amount: amount * 35, original_amount: amount, original_currency: 'USD',
});

function bill(account_id: string, card_id: string, entries: StatementEntry[]): Statement {
  const total = entries.reduce((sum, entry) => sum + entry.billed_amount, 0);
  return {
    account_id, statement_date: '2027-01-05', currency: 'THB', bank_reference: null,
    period_from: '2026-12-06', period_to: '2027-01-05', period_basis: 'statement', page_count: 1, pages: [1],
    opening_balance: 0, closing_balance: total, sections: [{ card_id, opening_balance: 0, closing_balance: total, entries }],
  };
}

/** The bill of the first 500, saved and linked; the settlements of its first 100 entries. */
function linkedBill(): Adjustment[] {
  const account = store.addAccount(ALICE, { source_id: 'c-1', name: 'Bank', identifier: null }, {}).account.id;
  const card = store.addCard(ALICE, { account_id: account, name: 'A', identifier: 'x1111' }, {}).card.id;
  const statement = bill(account, card, amounts.slice(0, 500).map(line));
  const { validation_token: validationToken } = store.bankStatements.preview(ALICE, statement);
  const id = store.bankStatements.save(ALICE, statement, { validationToken: validationToken! }, {}).statement_id;
  const { comparison, links } = store.bankStatements;
  const { items, token } = comparison.compare(ALICE, id);
  const pairs = items.filter((item) => item.entry).map((item) => ({
    entry_id: item.entry!.entry_id, transaction_id: item.transactions[0].id, owner_confirmed: true, reason: 'mine',
  }));
  return links.link(ALICE, { statementId: id, token }, pairs, {}).linked.slice(0, 100).map((made) => ({
    transaction_id: made.transaction_id, expected_revision: made.revision, operation: 'set_settlement', target: null,
    refund: null, link_id: made.link_id, owner_confirmed: false, adopt_original: false, reason: 'r', evidence: 'e',
  }));
}

// Preparing takes longer than the call, so it stands outside the test.
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'settlements-'));
  store = new LedgerStore(join(dir, 'bank.db'), { steps: FINISHED_SCHEMA, now: () => NOW });
  store.addSource(ALICE, {
    provider: 'line', source_id: 'c-1', base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-01-01',
  }, {});
  source = store.listSources(ALICE).sources.at(-1)!;
  store.publishRefresh(ALICE, [], amounts.map(purchase), [], [], [source]);
  // The chat is read past the days of the bill, so that no settlement needs the owner.
  const db = new Database(join(dir, 'bank.db'));
  db.prepare('UPDATE ledger_sources SET last_caught_up_at = ?').run(NOW);
  db.close();
  settling = linkedBill();
}, 60_000);

afterAll(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('takes the longest call', () => {
  it('settles 100 pairs at once', () => {
    const { adjusted } = store.adjustTransactions(ALICE, settling, {});
    const ids = settling.map((one) => one.transaction_id);
    const billed = store.listTransactions(ALICE, {
      resolved: store.resolveFilter(ALICE, {}), ids, order: 'ingest', limit: 100, text: false, changes: false,
    }).rows.map((row) => row.base_amount);
    expect(adjusted).toHaveLength(100);
    expect(billed.sort()).toEqual(amounts.slice(0, 100).map((amount) => amount * 35).sort());
  });
});
