import { describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';
import { LEDGER_SCHEMA_STEPS, applySchemaSteps, type SchemaStep } from './schema';
import { LedgerError } from './errors';
import { IDEMPOTENCY_TTL_MS, SETUP_ACTION, LedgerStore, type IngestOutcome } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';
import { requestHash } from './request-hash';

/** What step 26 gives a statement. */
const addedBy26 = (rows: object[]): object[] =>
  rows.map((row) => ({ ...row, closed_at: null, closed_as: null, reopened_at: null, reopened_for: null }));

/** What step 24 gives a transaction. */
const UNCORRECTED = {
  corrected_amount: null, corrected_currency: null, corrected_value_date: null, corrected_base: null, corrected_rate: null,
  corrected_date: null, corrected_at: null,
};

/** What steps 20, 21 and 24 give a transaction. */
const SETTLED_BY_21 = { settled_amount: null, settled_entry: null, adopted_amount: null, adopted_currency: null, ...UNCORRECTED };
const reversedBy20 = (rows: readonly object[]): object[] => rows.map((row) => ({ ...row, settlement_reversed: 0 }));

/** What steps 14 and 17 give a transaction of a ledger that an earlier release wrote. */
const ADDED_BY_14 = { origin: 'line', direct_account: null, revision: 1, hidden: 0, purchase_date: null, purchase_at: null, ...SETTLED_BY_21 };

/** Source rows of such a ledger with what step 16 gives them. */
const addedBy17 = (rows: readonly object[]): object[] => rows.map((row) => ({ ...row, purchase_date: null, purchase_at: null, ...SETTLED_BY_21 }));
const addedBy19 = (statements: readonly object[]): object[] => statements.map((row) => ({ ...row, staged_version: null }));
const informationalBy19 = (entries: readonly object[]): object[] => entries.map((row) => ({ ...row, informational: 0 }));
const orderedBy22 = (adjustments: readonly object[]): object[] => adjustments.map((row) => ({ ...row, order_basis: null }));
const discardedBy22 = (versions: readonly object[]): object[] => versions.map((row) => ({ ...row, discarded: 0 }));
const addedBy16 = (sources: readonly object[]): object[] => sources.map((source) => ({ ...source, unread_since: null }));

function tempDbPath(): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-store-'));
  return { dir, path: join(dir, 'bank', 'bank.db') };
}

function tableNames(path: string): string[] {
  const db = new Database(path, { readonly: true });
  try {
    return (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>)
      .map((row) => row.name);
  } finally {
    db.close();
  }
}

describe('LedgerStore lifecycle', () => {
  it('creates the ledger tables on a fresh file', () => {
    const { dir, path } = tempDbPath();
    const store = new LedgerStore(path);
    try {
      const tables = tableNames(path);
      expect(tables).toEqual(
        expect.arrayContaining([
          'ledger_accounts', 'ledger_adjustments', 'ledger_categories', 'ledger_changes', 'ledger_classification_trace', 'ledger_corrections', 'ledger_decided_evidence', 'ledger_distinct_payments', 'ledger_idempotency', 'ledger_investigations', 'ledger_merchant_categories',
          'ledger_merchant_patterns', 'ledger_merchants', 'ledger_message_evidence', 'ledger_messages', 'ledger_owners',
          'ledger_schema_steps', 'ledger_sources', 'ledger_statement_entries', 'ledger_statement_sections',
          'ledger_statement_matches', 'ledger_statement_versions', 'ledger_statements', 'ledger_tags', 'ledger_transaction_tags', 'ledger_transactions',
        ]),
      );
      const db = new Database(path, { readonly: true });
      try {
        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }, { step: 11 }, { step: 12 }, { step: 13 }, { step: 14 }, { step: 15 }, { step: 16 }, { step: 17 }, { step: 18 }, { step: 19 }, { step: 20 }, { step: 21 }, { step: 22 }, { step: 23 }, { step: 24 }, { step: 25 }, { step: 26 }]);
      } finally {
        db.close();
      }
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('leaves user_version and the legacy categories table alone', () => {
    const { dir, path } = tempDbPath();
    mkdirSync(join(dir, 'bank'));
    const raw = new Database(path);
    raw.exec('CREATE TABLE categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, pattern TEXT NOT NULL)');
    raw.prepare('INSERT INTO categories (name, pattern) VALUES (?, ?)').run('Legacy', 'Legacy');
    raw.pragma('user_version = 1');
    raw.close();

    const store = new LedgerStore(path);
    try {
      const db = new Database(path, { readonly: true });
      try {
        expect(db.pragma('user_version', { simple: true })).toBe(1);
        expect(db.prepare('SELECT name, pattern FROM categories').all()).toEqual([
          { name: 'Legacy', pattern: 'Legacy' },
        ]);
      } finally {
        db.close();
      }
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reopens without re-running steps and keeps rows', () => {
    const { dir, path } = tempDbPath();
    const first = new LedgerStore(path);
    const db = new Database(path);
    db.prepare(
      `INSERT INTO ledger_owners (owner, base_currency, timezone, revision, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('u-owner', 'THB', 'Asia/Bangkok', 1, 1000, 1000);
    db.close();
    first.close();

    const second = new LedgerStore(path);
    try {
      const check = new Database(path, { readonly: true });
      try {
        expect(check.prepare('SELECT owner, base_currency FROM ledger_owners').all()).toEqual([
          { owner: 'u-owner', base_currency: 'THB' },
        ]);
        expect(check.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }, { step: 11 }, { step: 12 }, { step: 13 }, { step: 14 }, { step: 15 }, { step: 16 }, { step: 17 }, { step: 18 }, { step: 19 }, { step: 20 }, { step: 21 }, { step: 22 }, { step: 23 }, { step: 24 }, { step: 25 }, { step: 26 }]);
      } finally {
        check.close();
      }
    } finally {
      second.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rolls back a failing step and closes the connection', () => {
    const { dir, path } = tempDbPath();
    const badSteps: readonly SchemaStep[] = [
      ...LEDGER_SCHEMA_STEPS,
      { step: 99, sql: 'CREATE TABLE ledger_x (a); SELECT nope FROM missing;' },
    ];
    const closeSpy = vi.spyOn(Database.prototype, 'close');
    try {
      expect(() => new LedgerStore(path, { steps: badSteps })).toThrow();
      expect(closeSpy).toHaveBeenCalledTimes(1);
    } finally {
      closeSpy.mockRestore();
    }

    // Inspect the failed file BEFORE reopening it: with defaults the runner
    // would create the tables and record step 1, hiding a non-rolled-back step.
    const failedTables = tableNames(path);
    expect(failedTables).not.toContain('ledger_x');
    expect(failedTables).not.toContain('ledger_schema_steps');
    expect(failedTables).not.toContain('ledger_owners');

    const store = new LedgerStore(path);
    try {
      const db = new Database(path, { readonly: true });
      try {
        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }, { step: 11 }, { step: 12 }, { step: 13 }, { step: 14 }, { step: 15 }, { step: 16 }, { step: 17 }, { step: 18 }, { step: 19 }, { step: 20 }, { step: 21 }, { step: 22 }, { step: 23 }, { step: 24 }, { step: 25 }, { step: 26 }]);
      } finally {
        db.close();
      }
    } finally {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs the work of one owner in turn, also after a failure, and never waits for another owner', async () => {
    const store = new LedgerStore(':memory:');
    try {
      const steps: string[] = [];
      let fail = (): void => undefined;
      const first = store.oneAtATime('u-a', () => new Promise<void>((_resolve, reject) => {
        fail = () => { steps.push('first'); reject(new Error('first failed')); };
      }));
      const second = store.oneAtATime('u-a', () => Promise.resolve(steps.push('second')));
      await store.oneAtATime('u-b', () => Promise.resolve(steps.push('other')));
      fail();
      await expect(first).rejects.toThrow('first failed');
      await second;
      expect(steps).toEqual(['other', 'first', 'second']);
    } finally {
      store.close();
    }
  });

  it('close is safe to call twice', () => {
    const { dir, path } = tempDbPath();
    const store = new LedgerStore(path);
    store.close();
    expect(() => store.close()).not.toThrow();
    rmSync(dir, { recursive: true, force: true });
  });

  it('has the same schema when a test creates it in one step', () => {
    const schemaOf = (steps?: SchemaStep[]): unknown => {
      const db = new Database(':memory:');
      applySchemaSteps(db, steps);
      return db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name').all();
    };
    expect(schemaOf(FINISHED_SCHEMA)).toEqual(schemaOf());
  });

  it('applies only steps above the recorded one', () => {
    const { dir, path } = tempDbPath();
    mkdirSync(join(dir, 'bank'), { recursive: true });
    const db = new Database(path);
    try {
      expect(applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 1), 1000)).toEqual([1]);
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-owner', 'THB', 'UTC', 1, 1, 1);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-owner', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
      `);
      const rows = (): unknown[] => [
        db.prepare('SELECT * FROM ledger_owners').all(), db.prepare('SELECT * FROM ledger_sources').all(),
      ];
      const before = rows();
      const applied = applySchemaSteps(db, undefined, 1500);
      expect(applied).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]);
      const [[owner], [source]] = before as object[][];
      expect(rows()).toEqual([[{ ...owner, classification_revision: 1 }], addedBy16([{ ...source, template_revision: null }])]);
      const again = applySchemaSteps(db, undefined, 2000);
      expect(again).toEqual([]);
      expect(db.prepare('SELECT step, applied_at FROM ledger_schema_steps').all()).toEqual([
        { step: 1, applied_at: 1000 },
        { step: 2, applied_at: 1500 },
        { step: 3, applied_at: 1500 },
        { step: 4, applied_at: 1500 },
        { step: 5, applied_at: 1500 },
        { step: 6, applied_at: 1500 },
        { step: 7, applied_at: 1500 },
        { step: 8, applied_at: 1500 },
        { step: 9, applied_at: 1500 },
        { step: 10, applied_at: 1500 },
        { step: 11, applied_at: 1500 },
        { step: 12, applied_at: 1500 },
        { step: 13, applied_at: 1500 },
        { step: 14, applied_at: 1500 },
        { step: 15, applied_at: 1500 },
        { step: 16, applied_at: 1500 },
        { step: 17, applied_at: 1500 },
        { step: 18, applied_at: 1500 },
        { step: 19, applied_at: 1500 },
        { step: 20, applied_at: 1500 },
        { step: 21, applied_at: 1500 },
        { step: 22, applied_at: 1500 },
        { step: 23, applied_at: 1500 },
        { step: 24, applied_at: 1500 },
        { step: 25, applied_at: 1500 },
        { step: 26, applied_at: 1500 },
      ]);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('adds steps 5 to 17 and values what is in the base currency', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 4), 1000);
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-owner', 'THB', 'UTC', 1, 1, 1);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-owner', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state)
          VALUES ('t-thb', 'u-owner', 1, 1, 5, 100, 'THB', 'out', '2026-06-01', 'checked'),
                 ('t-usd', 'u-owner', 1, 2, 5, 100, 'USD', 'out', '2026-06-01', 'unidentified');
      `);
      const rows = (): object[] => db.prepare('SELECT * FROM ledger_transactions ORDER BY seq').all() as object[];
      const [thb, usd] = rows();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]);
      const added = { fx_rate: null, balance_mismatch: 0, balance: null, balance_currency: null, merchant_id: null, comment: null, ...ADDED_BY_14 };
      expect(rows()).toEqual([{ ...thb, ...added, base_amount: 100 }, { ...usd, ...added, base_amount: null }]);
      expect(db.prepare('SELECT * FROM ledger_changes').all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('adds steps 3 to 17 to a ledger that has messages', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 2), 1000);
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-owner', 'THB', 'UTC', 1, 1, 1);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-owner', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
        INSERT INTO ledger_messages (owner, source, message_id, created_at_ms, text, imported, first_seen_at)
          VALUES ('u-owner', 1, 'm1', 5, 'hello', 0, 6);
      `);
      const [before] = db.prepare('SELECT * FROM ledger_messages').all() as object[];
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]);
      expect(db.prepare('SELECT * FROM ledger_messages').all())
        .toEqual([{ ...before, reread_failed_at: null, duplicate_group: null, reread_due: 0, unreadable: 0 }]);
    } finally {
      db.close();
    }
  });

  it('adds steps 4 to 17 to a ledger at step 3 and keeps its rows', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 3), 1000);
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-owner', 'THB', 'UTC', 1, 1, 1);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-owner', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, account_identifier, state)
          VALUES ('t1', 'u-owner', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'x1', 'unidentified');
      `);
      const rows = (): unknown[] => ['ledger_sources', 'ledger_transactions'].map((table) => db.prepare(`SELECT * FROM ${table}`).all());
      const before = rows();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]);
      const [[source], [transaction]] = before as object[][];
      const added = { base_amount: 100, fx_rate: null, balance_mismatch: 0, balance: null, balance_currency: null, merchant_id: null, comment: null, ...ADDED_BY_14 };
      expect(rows()).toEqual([addedBy16([{ ...source, template_revision: null }]), [{ ...transaction, ...added }]]);
    } finally {
      db.close();
    }
  });

  it('adds steps 7 to 17 and marks the messages whose last read found no template', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 6), 1000);
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-owner', 'THB', 'UTC', 1, 1, 1);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-owner', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
      `);
      const add = (id: string, ...kinds: string[]): void => {
        db.prepare(`
          INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state)
          VALUES (?, 'u-owner', 1, (SELECT COUNT(*) FROM ledger_transactions), 6, 100, 'THB', 'out', '2026-01-02', 'unidentified')`).run(id);
        db.prepare(`
          INSERT INTO ledger_messages (owner, source, message_id, created_at_ms, text, imported, transaction_id, first_seen_at)
          VALUES ('u-owner', 1, ?, 5, 'text', 0, ?, 6)`).run(id, id);
        for (const kind of kinds) {
          db.prepare(`INSERT INTO ledger_changes (owner, transaction_id, kind, at) VALUES ('u-owner', ?, ?, 6)`).run(id, kind);
        }
      };
      add('read', 'new');
      add('unread', 'new', 'unreadable', 'valued');
      add('read-again', 'new', 'unreadable', 'revised');
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]);
      expect(db.prepare('SELECT message_id, unreadable, reread_due FROM ledger_messages ORDER BY id').all()).toEqual([
        { message_id: 'read', unreadable: 0, reread_due: 0 },
        { message_id: 'unread', unreadable: 1, reread_due: 0 },
        { message_id: 'read-again', unreadable: 0, reread_due: 0 },
      ]);
    } finally {
      db.close();
    }
  });

  it('adds steps 6 to 17 to a ledger at step 5 and keeps its rows', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 5), 1000);
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-owner', 'THB', 'UTC', 1, 1, 1);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-owner', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state)
          VALUES ('t1', 'u-owner', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified');
      `);
      const rows = (): unknown[] => ['ledger_sources', 'ledger_transactions'].map((table) => db.prepare(`SELECT * FROM ${table}`).all());
      const before = rows();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]);
      const [[source], transactions] = before as object[][];
      expect(rows()).toEqual([addedBy16([{ ...source, template_revision: null }]), transactions.map((row) => ({ ...row, merchant_id: null, comment: null, ...ADDED_BY_14 }))]);
    } finally {
      db.close();
    }
  });

  it('gives every owner of an M1 ledger the built-in category', () => {
    const { dir, path } = tempDbPath();
    const m1 = new LedgerStore(path, { now: () => NOW, steps: LEDGER_SCHEMA_STEPS.slice(0, 7) });
    m1.close();
    const db = new Database(path);
    db.exec(`
      INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 1, 5, 6), ('u-bob', 'USD', 'UTC', 3, 7, 8);
      INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
        VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
      INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state)
        VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified');
    `);
    const rows = (): unknown[] => ['ledger_owners', 'ledger_sources', 'ledger_transactions']
      .map((table) => db.prepare(`SELECT * FROM ${table}`).all());
    const before = rows();
    const store = new LedgerStore(path, { now: () => NOW });
    try {
      const [owners, sources, transactions] = before as object[][];
      expect(rows()).toEqual([
        owners.map((row) => ({ ...row, classification_revision: 1 })), addedBy16(sources), transactions.map((row) => ({ ...row, merchant_id: null, comment: null, ...ADDED_BY_14 })),
      ]);
      for (const [owner, at] of [[ALICE, 5], [BOB, 7]] as const) {
        expect(store.categoryPage(owner, 50)).toEqual({
          categories: [{ name: 'internal transfer', built_in: true, revision: 1, created_at: at, updated_at: at }], last: null,
        });
      }
    } finally {
      store.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('LedgerStore classification step', () => {
  it('adds steps 9 to 17 to a ledger at step 8: revision 1 for each owner, an empty trace and unchanged rows', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 8), 1000);
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 4, 5, 6), ('u-bob', 'USD', 'UTC', 3, 7, 8);
        INSERT INTO ledger_categories (owner, name, name_key, built_in, revision, created_at, updated_at)
          VALUES ('u-alice', 'internal transfer', 'internal transfer', 1, 1, 5, 5);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state)
          VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified');
      `);
      const rows = (): object[][] => ['ledger_owners', 'ledger_categories', 'ledger_sources', 'ledger_transactions']
        .map((table) => db.prepare(`SELECT * FROM ${table}`).all() as object[]);
      const [owners, categories, sources, transactions] = rows();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]);
      expect(rows()).toEqual([
        owners.map((row) => ({ ...row, classification_revision: 1 })), categories, addedBy16(sources),
        transactions.map((row) => ({ ...row, merchant_id: null, comment: null, ...ADDED_BY_14 })),
      ]);
      expect(db.prepare('SELECT * FROM ledger_classification_trace').all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('adds steps 10 to 17 to a ledger at step 9: no merchant, and the answers and the trace unchanged', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 9), 1000);
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 4, 5, 6, 2);
        INSERT INTO ledger_categories (owner, name, name_key, built_in, revision, created_at, updated_at)
          VALUES ('u-alice', 'Food', 'food', 0, 1, 5, 5);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, merchant_code, state, category_id)
          VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'SHOP', 'checked', 1),
                 ('t2', 'u-alice', 1, 2, 6, 100, 'THB', 'out', '2026-01-02', 'SHOP', 'unidentified', NULL);
        INSERT INTO ledger_classification_trace (owner, transaction_id, set_by, at, state, category, reversal, refunded)
          VALUES ('u-alice', 't1', 'owner', 7, 'checked', 'Food', 0, 0);
      `);
      const rows = (): object[][] => ['ledger_owners', 'ledger_categories', 'ledger_sources', 'ledger_classification_trace', 'ledger_transactions']
        .map((table) => db.prepare(`SELECT * FROM ${table}`).all() as object[]);
      const before = rows();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]);
      const transactions = before.pop()!.map((row) => ({ ...row, merchant_id: null, comment: null, ...ADDED_BY_14 }));
      expect(rows()).toEqual([...before.with(2, addedBy16(before[2])), transactions]);
      expect(db.prepare('SELECT COUNT(*) FROM ledger_merchants').pluck().get()).toBe(0);
    } finally {
      db.close();
    }
  });

  it('adds steps 11 to 17 to a ledger at step 10: no tag, and every row unchanged', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 10), 1000);
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 4, 5, 6, 2);
        INSERT INTO ledger_merchants (owner, name, name_key, revision, created_at, updated_at) VALUES ('u-alice', 'Shop', 'shop', 1, 5, 5);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, refunded, merchant_id)
          VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'checked', 1, 1),
                 ('t2', 'u-alice', 1, 2, 6, 100, 'THB', 'out', '2026-01-02', 'suggested', 0, 1);
        INSERT INTO ledger_classification_trace (owner, transaction_id, set_by, at, state, merchant, reversal, refunded)
          VALUES ('u-alice', 't1', 'owner', 7, 'checked', 'Shop', 0, 1);
      `);
      const rows = (): object[][] => ['ledger_owners', 'ledger_merchants', 'ledger_sources', 'ledger_transactions', 'ledger_classification_trace']
        .map((table) => db.prepare(`SELECT * FROM ${table}`).all() as object[]);
      const before = rows();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]);
      const transactions = before[3].map((row) => ({ ...row, comment: null, ...ADDED_BY_14 }));
      expect(rows()).toEqual(before.with(2, addedBy16(before[2])).with(3, transactions));
      for (const table of ['ledger_tags', 'ledger_transaction_tags']) {
        expect(db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get(), table).toBe(0);
      }
    } finally {
      db.close();
    }
  });
});

describe('LedgerStore corrections step', () => {
  it('adds steps 12 to 17 to a ledger at step 11: no proposal, no comment, every other value unchanged, and one pending proposal per transaction', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 11), 1000);
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 4, 5, 6, 2);
        INSERT INTO ledger_tags (owner, name, name_key, revision, created_at, updated_at) VALUES ('u-alice', 'Trip', 'trip', 1, 5, 5);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, refunded)
          VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'checked', 1);
        INSERT INTO ledger_transaction_tags VALUES ('u-alice', 't1', 1);
      `);
      const rows = (): object[][] => ['ledger_owners', 'ledger_tags', 'ledger_sources', 'ledger_transactions', 'ledger_transaction_tags']
        .map((table) => db.prepare(`SELECT * FROM ${table}`).all() as object[]);
      const before = rows();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]);
      const transactions = before[3].map((row) => ({ ...row, comment: null, ...ADDED_BY_14 }));
      expect(rows()).toEqual(before.with(2, addedBy16(before[2])).with(3, transactions));
      expect(db.prepare('SELECT COUNT(*) FROM ledger_corrections').pluck().get()).toBe(0);

      const propose = (id: string, decision: string, decidedAt: number | null): unknown => db.prepare(`
        INSERT INTO ledger_corrections (id, owner, transaction_id, proposed_at, amount, currency, direction, date, decision, decided_at)
        VALUES (?, 'u-alice', 't1', 7, 200, 'THB', 'out', '2026-01-02', ?, ?)
      `).run(id, decision, decidedAt);
      propose('k1', 'replaced', 8);
      propose('k2', 'pending', null);
      expect(() => propose('k3', 'pending', null)).toThrow(/UNIQUE/);
      expect(() => propose('k4', 'rejected', null)).toThrow(/CHECK/);
    } finally {
      db.close();
    }
  });
});

describe('LedgerStore comments step', () => {
  it('adds steps 13 to 17 to a ledger at step 12: no comment, and every other value unchanged', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 12), 1000);
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 4, 5, 6, 2);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state)
          VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'checked'),
                 ('t2', 'u-alice', 1, 2, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified');
        INSERT INTO ledger_corrections (id, owner, transaction_id, proposed_at, amount, currency, direction, date, decision, decided_at)
          VALUES ('k1', 'u-alice', 't1', 7, 200, 'THB', 'out', '2026-01-02', 'pending', NULL);
      `);
      const rows = (): object[][] => ['ledger_owners', 'ledger_sources', 'ledger_transactions', 'ledger_corrections']
        .map((table) => db.prepare(`SELECT * FROM ${table}`).all() as object[]);
      const before = rows();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]);
      expect(rows()).toEqual(before.with(1, addedBy16(before[1])).with(2, before[2].map((row) => ({ ...row, comment: null, ...ADDED_BY_14 }))));
    } finally {
      db.close();
    }
  });
});

describe('LedgerStore additions step', () => {
  it('adds step 14 to a ledger at step 13: every row is of a bank message and otherwise unchanged', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 13), 1000);
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 4, 5, 6, 2);
        INSERT INTO ledger_tags (owner, name, name_key, revision, created_at, updated_at) VALUES ('u-alice', 'Trip', 'trip', 1, 5, 5);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, comment, base_amount)
          VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'checked', 'lunch', 100),
                 ('t2', 'u-alice', 1, 2, 6, 500, 'USD', 'out', '2026-01-02', 'unidentified', NULL, 17500);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, duplicate_of, base_amount)
          VALUES ('t3', 'u-alice', 1, 3, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified', 't1', 100);
        INSERT INTO ledger_transaction_tags VALUES ('u-alice', 't1', 1);
        INSERT INTO ledger_changes (owner, transaction_id, kind, at) VALUES ('u-alice', 't1', 'new', 6);
        INSERT INTO ledger_classification_trace (owner, transaction_id, set_by, at, state, category, reversal, refunded)
          VALUES ('u-alice', 't1', 'owner', 7, 'checked', NULL, 0, 0);
      `);
      const rows = (): object[][] => ['ledger_transactions', 'ledger_changes', 'ledger_classification_trace', 'ledger_transaction_tags']
        .map((table) => db.prepare(`SELECT * FROM ${table}`).all() as object[]);
      const [transactions, ...others] = rows();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]);
      expect(rows()).toEqual([transactions.map((row) => ({ ...row, ...ADDED_BY_14 })), ...others]);
    } finally {
      db.close();
    }
  });
});

describe('LedgerStore statement step', () => {
  it('adds step 15 to a ledger at step 14 and changes no row', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 14), 1000);
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 4, 5, 6, 2);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
        INSERT INTO ledger_accounts (id, owner, source, name, revision, created_at, updated_at)
          VALUES ('a-1', 'u-alice', 1, 'Bank', 1, 1, 1);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, base_amount)
          VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified', 100);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, base_amount, origin, direct_account, hidden)
          VALUES ('t2', 'u-alice', 1, 2, 6, 500, 'THB', 'out', '2026-01-02', 'unidentified', 500, 'manual', 'a-1', 1);
        INSERT INTO ledger_adjustments (owner, transaction_id, operation, actor, reason, evidence, at, revision, old_values, new_values)
          VALUES ('u-alice', 't2', 'hide', 'owner', 'r', 'e', 7, 2, '{}', '{}');
      `);
      const rows = (): unknown[] => ['ledger_owners', 'ledger_sources', 'ledger_accounts', 'ledger_transactions', 'ledger_adjustments']
        .map((table) => db.prepare(`SELECT * FROM ${table}`).all());
      const before = rows();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]);
      expect(rows()).toEqual(before.with(1, addedBy16(before[1] as object[])).with(3, addedBy17(before[3] as object[]))
        .with(4, orderedBy22(before[4] as object[])));
      expect(db.prepare('SELECT * FROM ledger_statements').all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('adds step 16 to a ledger at step 15 and changes no row', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 15), 1000);
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 4, 5, 6, 2);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
        INSERT INTO ledger_accounts (id, owner, source, name, revision, created_at, updated_at)
          VALUES ('a-1', 'u-alice', 1, 'Bank', 1, 1, 1);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, base_amount)
          VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified', 100);
        INSERT INTO ledger_statements (id, owner, account, statement_date, cards, current_version, state, revision, created_at, updated_at)
          VALUES ('s-1', 'u-alice', 'a-1', '2026-01-05', '[""]', 1, 'open', 1, 1, 1);
        INSERT INTO ledger_statement_versions (id, owner, statement, version, statement_date, currency, page_count, pages, state, problems,
          warnings, content_hash, created_at) VALUES ('v-1', 'u-alice', 's-1', 1, '2026-01-05', 'THB', 1, '[1]', 'open', '[]', '[]', 'h', 1);
        INSERT INTO ledger_statement_sections (owner, version, position) VALUES ('u-alice', 'v-1', 0);
        INSERT INTO ledger_statement_entries (id, owner, version, section, position, page, description, direction, billed_amount)
          VALUES ('e-1', 'u-alice', 'v-1', 1, 0, 1, 'Shop', 'debit', 100);
      `);
      const rows = (): unknown[] => ['ledger_accounts', 'ledger_transactions', 'ledger_statements', 'ledger_statement_versions',
        'ledger_statement_sections', 'ledger_statement_entries'].map((table) => db.prepare(`SELECT * FROM ${table}`).all());
      const before = rows();
      const source = db.prepare('SELECT * FROM ledger_sources').get() as object;
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26]);
      expect(rows()).toEqual(before.with(1, addedBy17(before[1] as object[]))
        .with(2, addedBy26(addedBy19(before[2] as object[]))).with(3, discardedBy22(before[3] as object[]))
        .with(5, informationalBy19(before[5] as object[])));
      expect(db.prepare('SELECT * FROM ledger_sources').get()).toEqual({ ...source, unread_since: null });
      expect(db.prepare('SELECT * FROM ledger_statement_matches').all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('adds step 17 to a ledger at step 16 and changes no row', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 16), 1000);
      db.pragma('foreign_keys = OFF');
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 4, 5, 6, 2);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, base_amount, origin)
          VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified', 100, 'line');
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, base_amount, origin, direct_account)
          VALUES ('t2', 'u-alice', 1, 2, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified', 100, 'manual', 'a-1');
        INSERT INTO ledger_statements (id, owner, account, statement_date, cards, current_version, state, revision, created_at, updated_at)
          VALUES ('s-1', 'u-alice', 'a-1', '2026-01-05', '[""]', 1, 'open', 1, 1, 1);
        INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at)
          VALUES ('u-alice', 'e-1', 't1', 'active', 1, 1);
      `);
      const transactions = db.prepare('SELECT * FROM ledger_transactions ORDER BY seq').all() as object[];
      const match = db.prepare('SELECT * FROM ledger_statement_matches').get() as object;
      expect(applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 17), 1500)).toEqual([17]);
      expect(db.prepare('SELECT * FROM ledger_transactions ORDER BY seq').all())
        .toEqual(transactions.map((row) => ({ ...row, purchase_date: null, purchase_at: null })));
      expect(db.prepare('SELECT * FROM ledger_statement_matches').get())
        .toEqual({ ...match, link_id: null, revision: 1, replaced: null });
      expect(db.prepare('SELECT * FROM ledger_decided_evidence').all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('adds step 18 to a ledger at step 17 and changes no row', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 17), 1000);
      db.pragma('foreign_keys = OFF');
      db.exec(`INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, base_amount, origin)
        VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified', 100, 'line')`);
      const transactions = db.prepare('SELECT * FROM ledger_transactions').all();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([18, 19, 20, 21, 22, 23, 24, 25, 26]);
      expect(db.prepare('SELECT * FROM ledger_transactions').all()).toEqual(transactions.map((row) => ({ ...(row as object), ...SETTLED_BY_21 })));
      expect(db.prepare('SELECT * FROM ledger_refund_pairs').all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('adds step 19 to a ledger at step 18 and changes no row', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 18), 1000);
      db.pragma('foreign_keys = OFF');
      db.exec(`
        INSERT INTO ledger_statements (id, owner, account, statement_date, cards, current_version, state, revision, created_at, updated_at)
          VALUES ('s1', 'u-alice', 'a1', '2027-01-05', '["c1"]', 1, 'open', 1, 1, 1);
        INSERT INTO ledger_statement_entries (id, owner, version, section, position, page, description, direction, billed_amount)
          VALUES ('e1', 'u-alice', 'v1', 1, 0, 1, 'Cafe', 'debit', 100);
        INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at) VALUES ('u-alice', 'e1', 't1', 'active', 1, 1);
        INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at) VALUES ('u-alice', 'e1', 't2', 'rejected', 1, 1);
        INSERT INTO ledger_refund_pairs (purchase, credit, owner, paired_at) VALUES ('t1', 't3', 'u-alice', 1);
      `);
      const tables = ['ledger_statements', 'ledger_statement_entries', 'ledger_statement_matches', 'ledger_refund_pairs'];
      const read = () => tables.map((name) => db.prepare(`SELECT * FROM ${name}`).all());
      const [statements, entries, matches, pairs] = read();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([19, 20, 21, 22, 23, 24, 25, 26]);
      expect(read()).toEqual([
        addedBy26(statements.map((row) => ({ ...(row as object), staged_version: null }))),
        entries.map((row) => ({ ...(row as object), informational: 0 })),
        reversedBy20(matches as object[]).map((row) => ({ ...row, added: 0 })), pairs,
      ]);
      expect(db.prepare('SELECT * FROM ledger_statement_overlap_reviews').all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('adds step 20 to a ledger at step 19 and changes no row', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 19), 1000);
      db.pragma('foreign_keys = OFF');
      db.exec(`
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, base_amount, origin)
          VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified', 100, 'line');
        INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at) VALUES ('u-alice', 'e1', 't1', 'active', 1, 1);
      `);
      const read = () => ['ledger_transactions', 'ledger_statement_matches'].map((name) => db.prepare(`SELECT * FROM ${name}`).all() as object[]);
      const [transactions, matches] = read();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([20, 21, 22, 23, 24, 25, 26]);
      expect(read()).toEqual([
        transactions.map((row) => ({ ...row, ...SETTLED_BY_21 })),
        matches.map((row) => ({ ...row, settlement_reversed: 0, added: 0 })),
      ]);
      const set = (change: string) => () => db.exec(`UPDATE ledger_transactions SET ${change}`);
      expect(set("settled_amount = 0, settled_entry = 'e1'")).toThrow(/CHECK/);
      expect(set('settled_amount = 1')).toThrow(/CHECK/);
      expect(set("settled_entry = 'e1'")).toThrow(/CHECK/);
    } finally {
      db.close();
    }
  });

  it('adds step 21 to a ledger at step 20 and changes no row', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 20), 1000);
      db.pragma('foreign_keys = OFF');
      db.exec(`
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, origin, settled_amount, settled_entry)
          VALUES ('plain', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified', 'line', NULL, NULL),
                 ('settled', 'u-alice', 1, 2, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified', 'line', 101, 'e1');
      `);
      const read = () => db.prepare('SELECT * FROM ledger_transactions ORDER BY seq').all() as object[];
      const before = read();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([21, 22, 23, 24, 25, 26]);
      expect(read()).toEqual(before.map((row) => ({ ...row, adopted_amount: null, adopted_currency: null, ...UNCORRECTED })));
      const set = (change: string, id: string) => () => db.exec(`UPDATE ledger_transactions SET ${change} WHERE id = '${id}'`);
      expect(set("adopted_amount = 1, adopted_currency = 'USD'", 'plain')).toThrow(/CHECK/);
      expect(set("adopted_amount = 0, adopted_currency = 'USD'", 'settled')).toThrow(/CHECK/);
      expect(set('adopted_amount = 1', 'settled')).toThrow(/CHECK/);
      expect(set("adopted_currency = 'USD'", 'settled')).toThrow(/CHECK/);
      set("adopted_amount = 1, adopted_currency = 'USD'", 'settled')();
      expect(set('settled_amount = NULL, settled_entry = NULL', 'settled')).toThrow(/CHECK/);
      set('settled_amount = NULL, settled_entry = NULL, adopted_amount = NULL, adopted_currency = NULL', 'settled')();
    } finally {
      db.close();
    }
  });

  it('adds step 22 to a ledger at step 21 and changes no row', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 21), 1000);
      db.pragma('foreign_keys = OFF');
      db.exec(`
        INSERT INTO ledger_statement_versions (id, owner, statement, version, statement_date, currency, page_count, pages, state, problems, warnings, content_hash, created_at)
          VALUES ('v1', 'u-alice', 's1', 1, '2027-01-05', 'THB', 1, '[1]', 'open', '[]', '[]', 'h', 1);
        INSERT INTO ledger_adjustments (owner, transaction_id, operation, actor, reason, evidence, at, revision, old_values, new_values)
          VALUES ('u-alice', 't1', 'hide', 'owner', 'r', 'e', 1, 2, '{}', '{}');
      `);
      const read = () => ['ledger_statement_versions', 'ledger_adjustments'].map((name) => db.prepare(`SELECT * FROM ${name}`).all() as object[]);
      const [versions, history] = read();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([22, 23, 24, 25, 26]);
      expect(read()).toEqual([versions.map((row) => ({ ...row, discarded: 0 })), history.map((row) => ({ ...row, order_basis: null }))]);
      expect(() => db.exec('UPDATE ledger_statement_versions SET discarded = 2')).toThrow(/CHECK/);
    } finally {
      db.close();
    }
  });

  it('adds step 23 to a ledger at step 22 and changes no row', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 22), 1000);
      db.pragma('foreign_keys = OFF');
      db.exec(`
        INSERT INTO ledger_accounts (id, owner, source, parent, name, identifier, revision, created_at, updated_at)
          VALUES ('account', 'u-alice', 1, NULL, 'Bank', NULL, 1, 1, 1), ('card', 'u-alice', 1, 'account', 'A', 'x1111', 1, 1, 1);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, origin, hidden, duplicate_of, account_identifier)
          VALUES ('linked', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'checked', 'line', 0, NULL, 'x1111'),
                 ('assigned', 'u-alice', 1, 2, 6, 200, 'THB', 'out', '2026-01-03', 'checked', 'line', 0, NULL, NULL),
                 ('hidden', 'u-alice', 1, 3, 6, 300, 'THB', 'out', '2026-01-04', 'checked', 'manual', 1, NULL, NULL),
                 ('unknown', 'u-alice', 1, 4, 6, 400, 'USD', 'out', '2026-01-05', 'checked', 'line', 0, 'linked', 'x9999'),
                 ('carded', 'u-alice', 1, 5, 6, 500, 'THB', 'in', '2026-01-06', 'checked', 'line', 0, 'linked', 'x1111'),
                 ('added', 'u-alice', 1, 6, 6, 600, 'THB', 'out', '2026-01-07', 'checked', 'manual', 0, 'linked', NULL);
        INSERT INTO ledger_decided_evidence (transaction_id, owner, account, amount, currency, direction, date)
          VALUES ('linked', 'u-alice', 'card', 100, 'THB', 'out', '2026-01-02'), ('assigned', 'u-alice', 'card', NULL, NULL, NULL, NULL);
      `);
      const read = () => ['ledger_transactions', 'ledger_accounts', 'ledger_decided_evidence']
        .map((name) => db.prepare(`SELECT * FROM ${name} ORDER BY 1`).all() as object[]);
      const [transactions, accounts, decided] = read();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([23, 24, 25, 26]);
      const added = { accepted: 0, accepted_identifier: null, accepted_record: null };
      expect(read()).toEqual([transactions.map((row) => ({ ...row, ...UNCORRECTED })), accounts, decided.map((row) => ({ ...row, ...added }))]);
      const marked = (id: string, amount: number, currency: string, direction: string, date: string, identifier: string, record: string | null) =>
        ({ transaction_id: id, decision: 'duplicate', owner: 'u-alice', amount, currency, direction, date, identifier, record });
      expect(db.prepare('SELECT * FROM ledger_message_evidence ORDER BY transaction_id').all()).toEqual([
        marked('carded', 500, 'THB', 'in', '2026-01-06', 'x1111', 'card'),
        marked('unknown', 400, 'USD', 'out', '2026-01-05', 'x9999', null),
      ]);
      expect(() => db.exec('UPDATE ledger_decided_evidence SET accepted = 2')).toThrow(/CHECK/);
    } finally {
      db.close();
    }
  });

  it('adds step 24 to a ledger at step 23 and changes no row', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 23), 1000);
      db.pragma('foreign_keys = OFF');
      db.exec(`
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, origin, hidden,
            duplicate_of, account_identifier, base_amount, purchase_date, direct_account, settled_amount, settled_entry,
            adopted_amount, adopted_currency)
          VALUES ('adopted', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'checked', 'line', 0, NULL, 'x1111', 100, NULL, NULL, 120, 'e1', 10, 'USD'),
                 ('assigned', 'u-alice', 1, 2, 6, 200, 'THB', 'out', '2026-01-03', 'checked', 'line', 0, NULL, NULL, 200, NULL, 'card', NULL, NULL, NULL, NULL),
                 ('hidden', 'u-alice', 1, 3, 6, 300, 'THB', 'out', '2026-01-04', 'checked', 'manual', 1, NULL, NULL, 300, NULL, NULL, NULL, NULL, NULL, NULL),
                 ('marked', 'u-alice', 1, 4, 6, 400, 'THB', 'out', '2026-01-05', 'checked', 'line', 0, 'adopted', NULL, 400, NULL, NULL, NULL, NULL, NULL, NULL),
                 ('unvalued', 'u-alice', 1, 5, 6, 500, 'USD', 'out', '2026-01-06', 'checked', 'line', 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
                 ('deleted', 'u-alice', 1, 6, 6, 600, 'THB', 'out', '2026-01-07', 'checked', 'line', 0, NULL, NULL, 600, '2026-01-06', NULL, NULL, NULL, NULL, NULL);
      `);
      const read = () => db.prepare('SELECT * FROM ledger_transactions ORDER BY seq').all() as object[];
      const before = read();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([24, 25, 26]);
      expect(read()).toEqual(before.map((row) => ({ ...row, ...UNCORRECTED })));
      const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'ledger_transactions'").pluck().all() as string[];
      expect(indexes).toEqual(expect.arrayContaining([
        'ledger_transactions_added_shown', 'ledger_transactions_corrected_day', 'ledger_transactions_corrected_unvalued', 'ledger_transactions_added_corrected',
      ]));
      const refused = (set: string) => () => db.exec(`UPDATE ledger_transactions SET ${set} WHERE id = 'assigned'`);
      for (const set of [
        "corrected_amount = 0, corrected_currency = 'THB', corrected_value_date = '2026-01-01'", 'corrected_amount = 1',
        "corrected_amount = 1, corrected_currency = 'THB'", 'corrected_base = 1',
        "corrected_amount = 1, corrected_currency = 'THB', corrected_value_date = '2026-01-01', corrected_rate = 1", 'corrected_at = 1',
      ]) expect(refused(set)).toThrow(/CHECK/);
    } finally {
      db.close();
    }
  });

  it('adds step 25 to a ledger at step 24 and changes no row', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 24), 1000);
      db.pragma('foreign_keys = OFF');
      db.exec(`
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, origin, base_amount)
          VALUES ('added', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'checked', 'statement', 100),
                 ('alert', 'u-alice', 1, 2, 6, 200, 'THB', 'out', '2026-01-03', 'checked', 'line', 200);
        INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at)
          VALUES ('u-alice', 'e-1', 'added', 'active', 1, 1), ('u-alice', 'e-2', 'added', 'rejected', 1, 1),
                 ('u-alice', 'e-3', 'alert', 'active', 1, 1);
      `);
      const read = () => ['ledger_transactions', 'ledger_statement_matches']
        .map((name) => db.prepare(`SELECT * FROM ${name} ORDER BY 1, 2`).all() as object[]);
      const [transactions, matches] = read();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([25, 26]);
      const added = [1, 1, 0];
      expect(read()).toEqual([transactions, matches.map((row, index) => ({ ...row, added: added[index] }))]);
      for (const table of ['ledger_investigations', 'ledger_distinct_payments']) {
        expect(db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get()).toBe(0);
      }
      const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'ledger_investigations'").pluck().all();
      expect(indexes).toEqual(expect.arrayContaining(['ledger_investigations_open', 'ledger_investigations_open_entry',
        'ledger_investigations_transaction', 'ledger_investigations_entry']));
    } finally {
      db.close();
    }
  });

  it('adds step 26 to a ledger at step 25 and changes no row', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 25), 1000);
      db.pragma('foreign_keys = OFF');
      db.exec(`
        INSERT INTO ledger_statements (id, owner, account, statement_date, cards, current_version, state, revision, created_at, updated_at)
          VALUES ('s-1', 'u-alice', 'a-1', '2026-01-31', '[]', 'v-1', 'open', 3, 1, 2);
      `);
      const before = db.prepare('SELECT * FROM ledger_statements').get() as object;
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([26]);
      expect(db.prepare('SELECT * FROM ledger_statements').get()).toEqual({
        ...before, closed_at: null, closed_as: null, reopened_at: null, reopened_for: null,
      });
      expect(db.prepare('SELECT COUNT(*) FROM ledger_statement_deferrals').pluck().get()).toBe(0);
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").pluck().all()).toEqual(expect.arrayContaining([
        'ledger_statements_closed', 'ledger_statement_deferrals_transaction',
      ]));
    } finally {
      db.close();
    }
  });

  it('refuses a deferral of another kind, twice, and half of a closing', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, undefined, 1000);
      db.pragma('foreign_keys = OFF');
      db.exec(`
        INSERT INTO ledger_statements (id, owner, account, statement_date, cards, current_version, state, revision, created_at, updated_at)
          VALUES ('s-1', 'u-alice', 'a-1', '2026-01-31', '[]', 'v-1', 'open', 1, 1, 1);
      `);
      const defer = db.prepare(`
        INSERT INTO ledger_statement_deferrals (statement, transaction_id, owner, kind, reason, deferred_at, amount, currency, direction, date)
        VALUES ('s-1', 't-1', 'u-alice', ?, 'r', 1, 100, 'THB', 'out', '2026-01-02')
      `);
      const failed = (code: string): unknown => expect.objectContaining({ code });
      expect(() => defer.run('later')).toThrow(failed('SQLITE_CONSTRAINT_CHECK'));
      defer.run('next_bill');
      expect(() => defer.run('elsewhere')).toThrow(failed('SQLITE_CONSTRAINT_PRIMARYKEY'));
      for (const set of ["closed_as = '{}'", 'closed_at = 1', "reopened_for = '[]'", 'reopened_at = 1']) {
        expect(() => db.exec(`UPDATE ledger_statements SET ${set}`)).toThrow(failed('SQLITE_CONSTRAINT_CHECK'));
      }
      db.exec("UPDATE ledger_statements SET closed_at = 1, closed_as = '{}', reopened_at = 1, reopened_for = '[]'");
      db.pragma('foreign_keys = ON');
      db.exec('DELETE FROM ledger_statements');
      expect(db.prepare('SELECT COUNT(*) FROM ledger_statement_deferrals').pluck().get()).toBe(0);
    } finally {
      db.close();
    }
  });

  it('keeps one open investigation of a transaction and of an entry', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, undefined, 1000);
      db.pragma('foreign_keys = OFF');
      const insert = db.prepare(`
        INSERT INTO ledger_investigations (id, owner, transaction_id, entry, reason, evidence, opened_at, opened_by, outcome, resolved_at)
        VALUES (?, 'u-alice', ?, ?, 'r', 'e', 1, 'agent', ?, ?)
      `);
      const unique = expect.objectContaining({ code: 'SQLITE_CONSTRAINT_UNIQUE' });
      insert.run('i-1', 't-1', 'e-1', null, null);
      expect(() => insert.run('i-2', 't-1', null, null, null)).toThrow(unique);
      expect(() => insert.run('i-3', 't-2', 'e-1', null, null)).toThrow(unique);
      insert.run('i-4', 't-2', null, null, null);
      insert.run('i-5', 't-3', null, null, null);
      insert.run('i-6', 't-1', 'e-1', 'hidden', 2);
      const check = expect.objectContaining({ code: 'SQLITE_CONSTRAINT_CHECK' });
      expect(() => insert.run('i-7', 't-4', null, 'hidden', null)).toThrow(check);
      expect(() => insert.run('i-8', 't-4', null, null, 2)).toThrow(check);
    } finally {
      db.close();
    }
  });

  it('clears the entry of an investigation when the entry is deleted', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, undefined, 1000);
      expect(db.pragma('foreign_key_list(ledger_investigations)')).toEqual(expect.arrayContaining([
        expect.objectContaining({ from: 'entry', table: 'ledger_statement_entries', on_delete: 'SET NULL' }),
      ]));
    } finally {
      db.close();
    }
  });

  it('refuses a row twice in pairs', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, undefined, 1000);
      db.pragma('foreign_keys = OFF');
      const pair = db.prepare("INSERT INTO ledger_refund_pairs (purchase, credit, owner, paired_at) VALUES (?, ?, 'u-alice', 1)");
      pair.run('t1', 't2');
      expect(() => pair.run('t1', 't3')).toThrow(expect.objectContaining({ code: 'SQLITE_CONSTRAINT_PRIMARYKEY' }));
      expect(() => pair.run('t3', 't2')).toThrow(expect.objectContaining({ code: 'SQLITE_CONSTRAINT_UNIQUE' }));
      expect(() => pair.run('t4', 't4')).toThrow(expect.objectContaining({ code: 'SQLITE_CONSTRAINT_CHECK' }));
    } finally {
      db.close();
    }
  });

  it('refuses a time without a day and a half of the evidence', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, undefined, 1000);
      db.pragma('foreign_keys = OFF');
      db.exec(`INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, base_amount, origin)
        VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified', 100, 'line')`);
      const check = expect.objectContaining({ code: 'SQLITE_CONSTRAINT_CHECK' });
      expect(() => db.exec('UPDATE ledger_transactions SET purchase_at = 1')).toThrow(check);
      const evidence = db.prepare(`INSERT INTO ledger_decided_evidence
        (transaction_id, owner, account, amount, currency, direction, date, day_from, day_to) VALUES (?, 'u-alice', 'a', ?, ?, ?, ?, ?, ?)`);
      expect(() => evidence.run('t1', 1, 'THB', 'out', null, null, null)).toThrow(check);
      expect(() => evidence.run('t1', null, null, null, null, '2026-01-01', null)).toThrow(check);
    } finally {
      db.close();
    }
  });

  it('keeps one active match for an entry and for a transaction', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, undefined, 1000);
      db.pragma('foreign_keys = OFF');
      const insert = db.prepare(`
        INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at)
        VALUES ('u-alice', ?, ?, ?, 1, 1)
      `);
      const unique = expect.objectContaining({ code: 'SQLITE_CONSTRAINT_UNIQUE' });
      insert.run('e-1', 't-1', 'active');
      expect(() => insert.run('e-1', 't-2', 'active')).toThrow(unique);
      expect(() => insert.run('e-2', 't-1', 'active')).toThrow(unique);
      insert.run('e-1', 't-2', 'rejected');
      insert.run('e-2', 't-1', 'rejected');
      expect(() => insert.run('e-1', 't-1', 'rejected')).toThrow(unique);
    } finally {
      db.close();
    }
  });

  it('keeps one statement of an identity, also without a bank reference', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, undefined, 1000);
      db.pragma('foreign_keys = OFF');
      const insert = db.prepare(`
        INSERT INTO ledger_statements (id, owner, account, statement_date, cards, bank_reference, current_version, state, revision, created_at, updated_at)
        VALUES (?, 'u-alice', 'a-1', '2026-01-05', '["c-1"]', ?, 1, 'open', 1, 1, 1)
      `);
      insert.run('s-1', null);
      expect(() => insert.run('s-2', null)).toThrow(expect.objectContaining({ code: 'SQLITE_CONSTRAINT_UNIQUE' }));
      insert.run('s-3', 'R-1');
    } finally {
      db.close();
    }
  });
});

const NOW = Date.parse('2026-05-31T12:00:00Z');

function ledgerError(fn: () => unknown): LedgerError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(LedgerError);
    return error as LedgerError;
  }
  throw new Error('Expected a LedgerError');
}

function makeStore(now: () => number = () => NOW): LedgerStore {
  return new LedgerStore(':memory:', { steps: FINISHED_SCHEMA, now });
}

const ALICE = 'u-alice';
const BOB = 'u-bob';

describe('LedgerStore settings and sources', () => {
  it('answers setup_required before the first source', () => {
    const store = makeStore();
    try {
      const cases: Array<() => unknown> = [
        () => store.getSettings(ALICE),
        () => store.listSources(ALICE),
        () => store.getSource(ALICE, 'line', 'c-chat'),
        () => store.updateSource(ALICE, 'line', 'c-chat', { label: 'x' }, {}),
        () => store.updateSettings(ALICE, { timezone: 'UTC' }, {}),
      ];
      for (const fn of cases) {
        const error = ledgerError(fn);
        expect(error.code).toBe('setup_required');
        expect(error.action).toBe(SETUP_ACTION);
      }
    } finally {
      store.close();
    }
  });

  it('requires base_currency and owner_timezone for the first source', () => {
    const store = makeStore();
    try {
      const missingCurrency = ledgerError(() =>
        store.addSource(ALICE, { provider: 'line', source_id: 'c-chat', owner_timezone: 'UTC' }, {}),
      );
      expect(missingCurrency.code).toBe('invalid_argument');
      expect(missingCurrency.details).toMatchObject({ field: 'base_currency' });

      const missingTimezone = ledgerError(() =>
        store.addSource(ALICE, { provider: 'line', source_id: 'c-chat', base_currency: 'THB' }, {}),
      );
      expect(missingTimezone.code).toBe('invalid_argument');
      expect(missingTimezone.details).toMatchObject({ field: 'owner_timezone' });

      expect(ledgerError(() => store.getSettings(ALICE)).code).toBe('setup_required');
    } finally {
      store.close();
    }
  });

  it('creates settings and the source on the first addSource', () => {
    const store = makeStore();
    try {
      const { settings, source } = store.addSource(
        ALICE,
        {
          provider: 'line',
          source_id: 'c-chat',
          base_currency: 'THB',
          owner_timezone: 'Asia/Bangkok',
        },
        {},
      );
      expect(settings).toEqual({ base_currency: 'THB', timezone: 'Asia/Bangkok', revision: 1 });
      expect(source).toMatchObject({
        provider: 'line',
        source_id: 'c-chat',
        native_id: 'c-chat',
        label: null,
        timezone: 'Asia/Bangkok',
        own_timezone: null,
        review_from: '2026-02-28',
        last_caught_up_at: null,
        last_error: null,
        revision: 1,
        created_at: NOW,
        updated_at: NOW,
      });
    } finally {
      store.close();
    }
  });

  it('refuses another base currency on addSource and updateSettings', () => {
    const store = makeStore();
    try {
      store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
      }, {});

      const addConflict = ledgerError(() =>
        store.addSource(ALICE, {
          provider: 'line', source_id: 'c-two', base_currency: 'USD', owner_timezone: 'Asia/Bangkok',
        }, {}),
      );
      expect(addConflict.code).toBe('conflict');
      expect(addConflict.details).toMatchObject({ current: 'THB' });

      const updateConflict = ledgerError(() =>
        store.updateSettings(ALICE, { base_currency: 'USD' }, {}),
      );
      expect(updateConflict.code).toBe('conflict');
      expect(updateConflict.details).toMatchObject({ current: 'THB' });

      const accepted = store.addSource(ALICE, {
        provider: 'line', source_id: 'c-two', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
      }, {});
      expect(accepted.settings.base_currency).toBe('THB');
    } finally {
      store.close();
    }
  });

  it('refuses another owner_timezone on a later addSource', () => {
    const store = makeStore();
    try {
      store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
      }, {});
      const error = ledgerError(() =>
        store.addSource(ALICE, {
          provider: 'line', source_id: 'c-two', base_currency: 'THB', owner_timezone: 'Europe/Berlin',
        }, {}),
      );
      expect(error.code).toBe('conflict');
      expect(error.action).toContain('update_settings');
      expect(store.getSettings(ALICE).timezone).toBe('Asia/Bangkok');
    } finally {
      store.close();
    }
  });

  it('refuses a duplicate source', () => {
    const store = makeStore();
    try {
      const input = { provider: 'line' as const, source_id: 'c-one', base_currency: 'THB', owner_timezone: 'Asia/Bangkok' };
      store.addSource(ALICE, input, {});
      const error = ledgerError(() => store.addSource(ALICE, input, {}));
      expect(error.code).toBe('conflict');
      expect(error.details).toMatchObject({ source: { source_id: 'c-one' } });
    } finally {
      store.close();
    }
  });

  it('inherits the owner timezone until the source sets its own', () => {
    const store = makeStore();
    try {
      const added = store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
      }, {});
      expect(added.source.timezone).toBe('Asia/Bangkok');
      expect(added.source.own_timezone).toBeNull();

      const updated = store.updateSettings(ALICE, { timezone: 'Europe/Berlin' }, {});
      expect(updated.settings.timezone).toBe('Europe/Berlin');
      expect(store.getSource(ALICE, 'line', 'c-one').source).toMatchObject({
        timezone: 'Europe/Berlin', own_timezone: null,
      });

      const own = store.updateSource(ALICE, 'line', 'c-one', { timezone: 'Asia/Tokyo' }, {});
      expect(own.source).toMatchObject({ timezone: 'Asia/Tokyo', own_timezone: 'Asia/Tokyo' });

      const inherited = store.updateSource(ALICE, 'line', 'c-one', { timezone: null }, {});
      expect(inherited.source).toMatchObject({ timezone: 'Europe/Berlin', own_timezone: null });
    } finally {
      store.close();
    }
  });

  it('clears a label with null and round-trips odd text', () => {
    const store = makeStore();
    try {
      store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC', label: 'Card "gold" 🥇',
      }, {});
      expect(store.getSource(ALICE, 'line', 'c-one').source.label).toBe('Card "gold" 🥇');
      const cleared = store.updateSource(ALICE, 'line', 'c-one', { label: null }, {});
      expect(cleared.source.label).toBeNull();
    } finally {
      store.close();
    }
  });

  it('keeps the revision on a no-op and raises it by 1 on a change', () => {
    let now = NOW;
    const store = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA, now: () => now });
    try {
      store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC', label: 'one',
      }, {});
      now += 1000;
      const noop = store.updateSource(ALICE, 'line', 'c-one', { label: 'one' }, {});
      expect(noop.source.revision).toBe(1);
      expect(noop.source.updated_at).toBe(NOW);

      now += 1000;
      const changed = store.updateSource(ALICE, 'line', 'c-one', { label: 'two' }, {});
      expect(changed.source.revision).toBe(2);
      expect(changed.source.updated_at).toBe(now);

      const settingsNoop = store.updateSettings(ALICE, { timezone: 'UTC' }, {});
      expect(settingsNoop.settings.revision).toBe(1);
      const settingsChanged = store.updateSettings(ALICE, { timezone: 'Europe/Berlin' }, {});
      expect(settingsChanged.settings.revision).toBe(2);
    } finally {
      store.close();
    }
  });

  it('checks expected_revision on every write', () => {
    const store = makeStore();
    try {
      store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC', label: 'one',
      }, {});
      store.updateSource(ALICE, 'line', 'c-one', { label: 'two' }, {}); // revision 2

      const staleSource = ledgerError(() =>
        store.updateSource(ALICE, 'line', 'c-one', { label: 'three' }, { expectedRevision: 1 }),
      );
      expect(staleSource.code).toBe('conflict');
      expect(staleSource.details).toMatchObject({ current_revision: 2 });
      expect(store.getSource(ALICE, 'line', 'c-one').source.label).toBe('two');

      const staleSettings = ledgerError(() =>
        store.updateSettings(ALICE, { timezone: 'Asia/Tokyo' }, { expectedRevision: 2 }),
      );
      expect(staleSettings.code).toBe('conflict');
      expect(staleSettings.details).toMatchObject({ current_revision: 1 });

      // A stale add_source that also proposes another base currency or owner
      // timezone still reports the settings revision.
      for (const input of [
        { provider: 'line' as const, source_id: 'c-two', base_currency: 'USD', owner_timezone: 'Asia/Bangkok' },
        { provider: 'line' as const, source_id: 'c-two', base_currency: 'THB', owner_timezone: 'Asia/Tokyo' },
      ]) {
        const staleAdd = ledgerError(() => store.addSource(ALICE, input, { expectedRevision: 9 }));
        expect(staleAdd.code).toBe('conflict');
        expect(staleAdd.details).toMatchObject({ current_revision: 1 });
      }
    } finally {
      store.close();
    }
  });

  it('refuses any expected_revision before settings exist', () => {
    const store = makeStore();
    try {
      const error = ledgerError(() =>
        store.addSource(ALICE, {
          provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC',
        }, { expectedRevision: 1 }),
      );
      expect(error.code).toBe('conflict');
      expect(error.details).toMatchObject({ current_revision: null });
      expect(ledgerError(() => store.getSettings(ALICE)).code).toBe('setup_required');
    } finally {
      store.close();
    }
  });

  it('scopes every lookup by owner', () => {
    const store = makeStore();
    try {
      store.addSource(ALICE, {
        provider: 'line', source_id: 'c-shared', base_currency: 'THB', owner_timezone: 'UTC', label: 'alice',
      }, {});
      store.addSource(BOB, {
        provider: 'line', source_id: 'c-shared', base_currency: 'USD', owner_timezone: 'UTC', label: 'bob',
      }, {});

      expect(store.getSource(ALICE, 'line', 'c-shared').source.label).toBe('alice');
      expect(store.getSource(BOB, 'line', 'c-shared').source.label).toBe('bob');

      const missing = ledgerError(() => store.getSource(BOB, 'line', 'c-alice-only'));
      expect(missing.code).toBe('not_found');

      store.addSource(ALICE, {
        provider: 'line', source_id: 'c-alice-only', base_currency: 'THB', owner_timezone: 'UTC',
      }, {});
      const otherOwners = ledgerError(() => store.getSource(BOB, 'line', 'c-alice-only'));
      expect(otherOwners.code).toBe('not_found');
      expect(store.listSources(BOB).sources.map((source) => source.source_id)).toEqual(['c-shared']);
      expect(store.listSources(ALICE).sources.map((source) => source.source_id)).toEqual(['c-shared', 'c-alice-only']);
    } finally {
      store.close();
    }
  });

  it('refuses a second first-source with another currency through another store', () => {
    const { dir, path } = tempDbPath();
    const first = new LedgerStore(path, { now: () => NOW });
    const second = new LedgerStore(path, { now: () => NOW });
    try {
      first.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC',
      }, {});
      const error = ledgerError(() =>
        second.addSource(ALICE, {
          provider: 'line', source_id: 'c-two', base_currency: 'USD', owner_timezone: 'UTC',
        }, {}),
      );
      expect(error.code).toBe('conflict');
      expect(error.details).toMatchObject({ current: 'THB' });
    } finally {
      first.close();
      second.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('pins a source when it is given the owner timezone explicitly', () => {
    const store = makeStore();
    try {
      store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
      }, {});
      const pinned = store.updateSource(ALICE, 'line', 'c-one', { timezone: 'Asia/Bangkok' }, {});
      expect(pinned.source.own_timezone).toBe('Asia/Bangkok');
      expect(pinned.source.revision).toBe(2);

      store.updateSettings(ALICE, { timezone: 'Europe/Berlin' }, {});
      expect(store.getSource(ALICE, 'line', 'c-one').source).toMatchObject({
        timezone: 'Asia/Bangkok', own_timezone: 'Asia/Bangkok',
      });
    } finally {
      store.close();
    }
  });

  it('replays update_source once and keeps the first updated_at', () => {
    let now = NOW;
    const store = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA, now: () => now });
    try {
      store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC', label: 'one',
      }, {});
      now += 1000;
      const args = { action: 'update_source', provider: 'line', source_id: 'c-one', label: 'two' };
      const keys = { idempotencyKey: 'k', requestHash: requestHash(args) };
      const first = store.updateSource(ALICE, 'line', 'c-one', { label: 'two' }, keys);
      now += 1000;
      const replay = store.updateSource(ALICE, 'line', 'c-one', { label: 'two' }, keys);

      expect(replay).toEqual(first);
      expect(store.getSource(ALICE, 'line', 'c-one').source.revision).toBe(2);
      expect(store.getSource(ALICE, 'line', 'c-one').source.updated_at).toBe(NOW + 1000);
    } finally {
      store.close();
    }
  });

  it('replays a retried add_source instead of answering conflict', () => {
    const store = makeStore();
    try {
      const args = {
        action: 'add_source', provider: 'line', source_id: 'c-one',
      };
      const keys = { idempotencyKey: 'retry-me', requestHash: requestHash(args) };
      const first = store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC',
      }, keys);
      const replay = store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC',
      }, keys);
      expect(replay).toEqual(first);
      expect(store.listSources(ALICE).sources).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it('refuses a reused key with other arguments and records only successes', () => {
    const store = makeStore();
    try {
      store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC',
      }, {});
      // A refused write (duplicate source) must not be recorded.
      const refusedKeys = {
        idempotencyKey: 'k', requestHash: requestHash({ action: 'add_source', source_id: 'c-one' }),
      };
      const refused = ledgerError(() => store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC',
      }, refusedKeys));
      expect(refused.code).toBe('conflict');
      const applied = store.updateSource(ALICE, 'line', 'c-one', { label: 'later' }, refusedKeys);
      expect(applied.source.label).toBe('later');

      const otherHash = ledgerError(() => store.updateSource(ALICE, 'line', 'c-one', { label: 'other' }, {
        idempotencyKey: 'k', requestHash: requestHash({ action: 'update_source', label: 'other' }),
      }));
      expect(otherHash.code).toBe('conflict');
      expect(otherHash.details).toMatchObject({ reason: 'idempotency_key_reused' });
      expect(store.getSource(ALICE, 'line', 'c-one').source.label).toBe('later');
    } finally {
      store.close();
    }
  });

  it('expires keys after 24 hours', () => {
    let now = NOW;
    const store = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA, now: () => now });
    try {
      store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC', label: 'one',
      }, {});
      const args = { action: 'update_source', label: 'two' };
      store.updateSource(ALICE, 'line', 'c-one', { label: 'two' }, {
        idempotencyKey: 'k', requestHash: requestHash(args),
      });
      now += IDEMPOTENCY_TTL_MS + 1;
      const applied = store.updateSource(ALICE, 'line', 'c-one', { label: 'three' }, {
        idempotencyKey: 'k', requestHash: requestHash({ action: 'update_source', label: 'three' }),
      });
      expect(applied.source.label).toBe('three');
      expect(applied.source.revision).toBe(3);
    } finally {
      store.close();
    }
  });

  it('keeps idempotency keys per owner', () => {
    const store = makeStore();
    try {
      store.addSource(ALICE, {
        provider: 'line', source_id: 'c-alice', base_currency: 'THB', owner_timezone: 'UTC',
      }, {});
      store.addSource(BOB, {
        provider: 'line', source_id: 'c-bob', base_currency: 'USD', owner_timezone: 'UTC',
      }, {});
      const args = { action: 'update_source', label: 'alice-label' };
      store.updateSource(ALICE, 'line', 'c-alice', { label: 'alice-label' }, {
        idempotencyKey: 'same-key', requestHash: requestHash(args),
      });
      const bobResult = store.updateSource(BOB, 'line', 'c-bob', { label: 'bob-label' }, {
        idempotencyKey: 'same-key', requestHash: requestHash({ action: 'update_source', label: 'bob-label' }),
      });
      expect(bobResult.source.label).toBe('bob-label');
    } finally {
      store.close();
    }
  });

  it('replays an add_source retry across midnight in the source timezone', () => {
    let now = Date.parse('2026-05-31T16:59:00Z'); // 23:59 in Bangkok
    const store = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA, now: () => now });
    try {
      const args = {
        action: 'add_source', provider: 'line', source_id: 'c-one', owner_timezone: 'Asia/Bangkok',
      };
      const keys = { idempotencyKey: 'midnight', requestHash: requestHash(args) };
      const first = store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
      }, keys);
      now = Date.parse('2026-05-31T17:01:00Z'); // 00:01 in Bangkok
      const replay = store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
      }, keys);
      expect(replay).toEqual(first);
      expect(replay.source.review_from).toBe('2026-02-28');
    } finally {
      store.close();
    }
  });

  it('defaults review_from in the source effective timezone and accepts an explicit date', () => {
    // 2026-06-01T15:30Z is 2026-06-02 00:30 in Asia/Tokyo.
    const tokyoStore = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA, now: () => Date.parse('2026-06-01T15:30:00Z') });
    try {
      const { source } = tokyoStore.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC', timezone: 'Asia/Tokyo',
      }, {});
      // Tokyo's 2 June minus three months is 2026-03-02.
      expect(source.review_from).toBe('2026-03-02');
    } finally {
      tokyoStore.close();
    }

    const store = makeStore();
    try {
      const { source } = store.addSource(ALICE, {
        provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC', review_from: '2026-01-01',
      }, {});
      expect(source.review_from).toBe('2026-01-01');
    } finally {
      store.close();
    }
  });
});

describe('LedgerStore fetch errors and owners', () => {
  const add = (store: LedgerStore, owner: string, sourceId: string): void => {
    store.addSource(owner, { provider: 'line', source_id: sourceId, base_currency: 'THB', owner_timezone: 'UTC' }, {});
  };

  it('keeps the latest fetch error with its time, without a new revision', () => {
    let now = NOW;
    const store = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA, now: () => now });
    try {
      add(store, ALICE, 'c-one');
      const [before] = store.listSources(ALICE).sources;
      const get = () => store.listSources(ALICE).sources[0];
      now += 1000;
      store.publishRefresh(ALICE, [], [], [{ source: before, error: { code: 'session_expired', message: 'sign in' } }]);
      expect(get()).toEqual({ ...before, last_error: { code: 'line_session_expired', message: 'sign in', at: now } });
      store.publishRefresh(ALICE, [], [], [{ source: before, error: { code: 'unavailable', message: 'offline' } }]);
      expect(get().last_error).toEqual({ code: 'unavailable', message: 'offline', at: now });

      store.publishRefresh(ALICE, [{ source: before, at: now }], []);
      expect(get()).toMatchObject({ last_caught_up_at: now, last_error: { code: 'unavailable' } });
      store.publishRefresh(ALICE, [], [], [{ source: before, error: null }]);
      expect(get()).toEqual({ ...before, last_caught_up_at: now, last_error: null });
    } finally {
      store.close();
    }
  });

  it('lists each owner of a source once', () => {
    const store = makeStore();
    try {
      add(store, BOB, 'c-one');
      add(store, ALICE, 'c-one');
      add(store, ALICE, 'c-two');
      expect(store.owners()).toEqual([ALICE, BOB]);
    } finally {
      store.close();
    }
  });
});

describe('LedgerStore accounts and cards', () => {
  const fail = (work: () => unknown): LedgerError['details'] & { code: string } => {
    const error = ledgerError(work);
    return { code: error.code, ...error.details };
  };

  function withSources(): LedgerStore {
    const store = makeStore();
    for (const source of ['c-1', 'c-2']) {
      store.addSource(ALICE, { provider: 'line', source_id: source, base_currency: 'THB', owner_timezone: 'UTC' }, {});
    }
    store.addSource(BOB, { provider: 'line', source_id: 'c-1', base_currency: 'THB', owner_timezone: 'UTC' }, {});
    return store;
  }

  it('keeps an identifier for one record of a source, account or card', () => {
    const store = withSources();
    const { account } = store.addAccount(ALICE, { source_id: 'c-1', name: 'Savings', identifier: 'x1' }, {});
    expect(account).toEqual({
      id: expect.any(String), provider: 'line', source_id: 'c-1', name: 'Savings', identifier: 'x1',
      revision: 1, created_at: NOW, updated_at: NOW,
    });
    expect(fail(() => store.addCard(ALICE, { account_id: account.id, name: 'Visa', identifier: 'x1' }, {})))
      .toEqual({ code: 'conflict', account });
    const { card } = store.addCard(ALICE, { account_id: account.id, name: 'Visa', identifier: 'x2' }, {});
    expect(card).toMatchObject({ account_id: account.id, source_id: 'c-1', identifier: 'x2' });
    expect(fail(() => store.updateAccount(ALICE, account.id, { identifier: 'x2' }, {}))).toEqual({ code: 'conflict', card });

    // Compared exactly, and only within one source of one owner.
    store.addAccount(ALICE, { source_id: 'c-1', name: 'Upper case', identifier: 'X1' }, {});
    store.addAccount(ALICE, { source_id: 'c-2', name: 'Other chat', identifier: 'x1' }, {});
    store.addAccount(BOB, { source_id: 'c-1', name: 'Other owner', identifier: 'x1' }, {});
    // Any number of records may have none.
    for (const name of ['One', 'Two']) store.addAccount(ALICE, { source_id: 'c-1', name, identifier: null }, {});
    store.close();
  });

  it('frees an identifier that is cleared', () => {
    const store = withSources();
    const { account } = store.addAccount(ALICE, { source_id: 'c-1', name: 'Savings', identifier: 'x1' }, {});
    const { card } = store.addCard(ALICE, { account_id: account.id, name: 'Visa', identifier: 'x2' }, {});
    expect(store.updateCard(ALICE, card.id, { identifier: null }, {}).card).toMatchObject({ identifier: null, revision: 2 });
    expect(store.updateAccount(ALICE, account.id, { identifier: 'x2' }, {}).account.identifier).toBe('x2');
    store.close();
  });

  it('moves a card only to an account of its own source', () => {
    const store = withSources();
    const add = (source: string, name: string): string =>
      store.addAccount(ALICE, { source_id: source, name, identifier: null }, {}).account.id;
    const [first, second, elsewhere] = [add('c-1', 'First'), add('c-1', 'Second'), add('c-2', 'Elsewhere')];
    const { card } = store.addCard(ALICE, { account_id: first, name: 'Visa', identifier: 'x1' }, {});
    expect(store.updateCard(ALICE, card.id, { account_id: second }, {}).card).toMatchObject({ account_id: second, revision: 2 });
    for (const target of [elsewhere, card.id]) {
      expect(fail(() => store.updateCard(ALICE, card.id, { account_id: target }, {})))
        .toEqual({ code: 'invalid_argument', field: 'account_id' });
    }
    expect(store.cardPage(ALICE, second, 10).cards).toMatchObject([{ id: card.id, revision: 2 }]);
    expect(store.cardPage(ALICE, first, 10).cards).toEqual([]);
    store.close();
  });

  it('checks revisions, replays keys and leaves a no-op alone', () => {
    const store = withSources();
    const input = { source_id: 'c-1', name: 'Savings', identifier: 'x1' };
    const keys = { idempotencyKey: 'k', requestHash: 'h' };
    const added = store.addAccount(ALICE, input, keys);
    expect(store.addAccount(ALICE, input, keys)).toEqual(added);
    const { id } = added.account;
    expect(store.updateAccount(ALICE, id, { name: 'Savings', identifier: 'x1' }, { expectedRevision: 1 }).account.revision).toBe(1);
    expect(store.updateAccount(ALICE, id, { name: 'Main' }, { expectedRevision: 1 }).account).toMatchObject({ name: 'Main', revision: 2 });
    const stale = { expectedRevision: 1 };
    expect(fail(() => store.updateAccount(ALICE, id, { name: 'Old' }, stale))).toEqual({ code: 'conflict', current_revision: 2 });
    // An added record has no revision yet, so the one of the settings is compared, as for a source.
    expect(fail(() => store.addCard(ALICE, { account_id: id, name: 'Visa', identifier: 'x2' }, { expectedRevision: 9 })))
      .toEqual({ code: 'conflict', current_revision: 1 });
    expect(store.accountPage(ALICE, undefined, 10).accounts).toHaveLength(1);

    const cardInput = { account_id: id, name: 'Visa', identifier: 'x2' };
    const cardKeys = { idempotencyKey: 'k2', requestHash: 'h2' };
    const { card } = store.addCard(ALICE, cardInput, cardKeys);
    expect(store.addCard(ALICE, cardInput, cardKeys)).toEqual({ card });
    expect(store.cardPage(ALICE, undefined, 10).cards).toEqual([card]);
    store.updateCard(ALICE, card.id, { name: 'Master' }, {});
    expect(fail(() => store.updateCard(ALICE, card.id, { name: 'Old' }, stale))).toEqual({ code: 'conflict', current_revision: 2 });
    store.close();
  });
});

describe('LedgerStore categories', () => {
  const setup = (): LedgerStore => {
    const store = makeStore();
    for (const owner of [ALICE, BOB]) {
      store.addSource(owner, { provider: 'line', source_id: 'c-1', base_currency: 'THB', owner_timezone: 'UTC' }, {});
    }
    return store;
  };
  const names = (store: LedgerStore, owner = ALICE): string[] => store.categoryPage(owner, 50).categories.map(({ name }) => name);

  it('compares names without regard to case or to how an accent is encoded, and keeps them as written', () => {
    const store = setup();
    store.addCategory(ALICE, 'Caf\u00e9', {});
    store.addCategory(ALICE, 'อาหาร', {});
    store.addCategory(ALICE, 'J\u030c', {});
    store.addCategory(ALICE, 'Продукты', {});
    for (const [name, taken] of [['CAFE\u0301', 'Caf\u00e9'], ['\u01f0', 'J\u030c'], ['продукты', 'Продукты'], ['อาหาร', 'อาหาร'], ['Internal Transfer', 'internal transfer']]) {
      const error = ledgerError(() => store.addCategory(ALICE, name, {}));
      expect(error).toMatchObject({ code: 'conflict', details: { category: { name: taken } } });
    }
    expect(names(store)).toEqual(['internal transfer', 'Caf\u00e9', 'อาหาร', 'J\u030c', 'Продукты']);
    // Each owner has their own names.
    store.addCategory(BOB, 'CAF\u00c9', {});
    expect(names(store, BOB)).toEqual(['internal transfer', 'CAF\u00c9']);
    store.close();
  });

  it('renames in place: another case of the own name, no change, and a name that is taken', () => {
    const store = setup();
    store.addCategory(ALICE, 'Food', {});
    store.addCategory(ALICE, 'Taxi', {});
    expect(store.renameCategory(ALICE, 'food', 'FOOD', { expectedRevision: 1 }).category).toMatchObject({ name: 'FOOD', revision: 2 });
    expect(store.renameCategory(ALICE, 'food', 'FOOD', {}).category).toMatchObject({ name: 'FOOD', revision: 2 });
    expect(ledgerError(() => store.renameCategory(ALICE, 'FOOD', 'taxi', {}))).toMatchObject({ code: 'conflict' });
    expect(ledgerError(() => store.renameCategory(ALICE, 'FOOD', 'Meals', { expectedRevision: 1 })))
      .toMatchObject({ code: 'conflict', details: { current_revision: 2 } });
    expect(names(store)).toEqual(['internal transfer', 'FOOD', 'Taxi']);
    store.close();
  });

  it('never uses the id of a deleted category again', () => {
    const store = setup();
    const ids = (): number[] => (store as unknown as { db: Database.Database }).db
      .prepare('SELECT id FROM ledger_categories ORDER BY id').pluck().all() as number[];
    store.addCategory(ALICE, 'Food', {});
    const last = ids().pop()!;
    expect(store.deleteCategory(ALICE, 'food', {})).toEqual({ deleted: 'Food' });
    store.addCategory(ALICE, 'Food', {});
    expect(ids().pop()).toBe(last + 1);
    store.close();
  });
});

describe('LedgerStore found messages', () => {
  const facts = {
    amount: 100, currency: 'THB', direction: 'out' as const, date: '2026-01-05', occurred_at: null,
    account_identifier: null, merchant_code: null,
  };
  function setup() {
    const store = makeStore();
    store.addSource(ALICE, {
      provider: 'line', source_id: 'c-1', base_currency: 'THB', owner_timezone: 'UTC', review_from: '2026-03-01',
    }, {});
    const [source] = store.listSources(ALICE).sources;
    const outcome = (id: string): IngestOutcome => ({
      source,
      message: { id, createdAtMs: 1, text: 'PAY', imported: false },
      record: null,
      possibleDuplicates: [],
      result: { facts, account: { amount: null, currency: null, balance: null }, reversal: false },
    });
    const publish = (outcomes: IngestOutcome[], found?: { ids: string[]; afterSeq: number }): number =>
      store.publishRefresh(ALICE, [], outcomes, [], [], [], found && { source, ...found });
    return { store, source, outcome, publish };
  }

  it('counts what a found message added and marks it whatever its date', () => {
    const { store, source, outcome, publish } = setup();
    expect(store.lastSeq(ALICE)).toBe(0);
    expect(publish([outcome('m1')], { ids: ['m1'], afterSeq: 0 })).toBe(1);
    expect(store.transactionCounts(ALICE, source)).toEqual({ open: 1, needs_review: 1, proposed_corrections: 0 });
    expect(store.lastSeq(ALICE)).toBe(1);
    store.close();
  });

  it('does not mark a transaction stored before the re-request', () => {
    const { store, source, outcome, publish } = setup();
    publish([outcome('m1')]);
    expect(publish([], { ids: ['m1'], afterSeq: store.lastSeq(ALICE) })).toBe(0);
    expect(store.transactionCounts(ALICE, source)).toEqual({ open: 1, needs_review: 0, proposed_corrections: 0 });
    store.close();
  });

  it('accepts the same find twice', () => {
    const { store, outcome, publish } = setup();
    expect(publish([outcome('m1')], { ids: ['m1'], afterSeq: 0 })).toBe(1);
    expect(publish([], { ids: ['m1'], afterSeq: 0 })).toBe(1);
    store.close();
  });

  it('marks a found message that is recorded later', () => {
    const { store, source, outcome, publish } = setup();
    expect(publish([], { ids: ['m1'], afterSeq: 0 })).toBe(0);
    publish([outcome('m1')]);
    expect(store.transactionCounts(ALICE, source)).toEqual({ open: 1, needs_review: 1, proposed_corrections: 0 });
    store.close();
  });
});

describe('LedgerStore template check', () => {
  const facts = {
    amount: 100, currency: 'THB', direction: 'out' as const, date: '2026-01-05', occurred_at: null,
    account_identifier: null, merchant_code: null,
  };
  const account = { amount: null, currency: null, balance: null };
  const read = { facts, account, reversal: false };
  function setup() {
    const store = makeStore();
    for (const owner of [ALICE, BOB]) {
      store.addSource(owner, { provider: 'line', source_id: 'c-1', base_currency: 'THB', owner_timezone: 'UTC' }, {});
    }
    const publish = (owner: string, id: string, at: number, result: IngestOutcome['result'], record: number | null = null) => {
      const [source] = store.listSources(owner).sources;
      store.publishRefresh(owner, [], [{
        source, message: { id, createdAtMs: at, text: `PAY ${id}`, imported: false }, record, possibleDuplicates: [], result,
      }]);
    };
    const [source] = store.listSources(ALICE).sources;
    const rows = () => store.checkedRecords(ALICE, source);
    return { store, source, publish, rows };
  }

  it('checkedRecords gives the messages of one owner with their transactions', () => {
    const { store, publish, rows } = setup();
    publish(ALICE, 'm2', 2, null);
    publish(ALICE, 'm1', 1, read);
    publish(BOB, 'b1', 1, read);
    const records = rows();
    expect(records.map((r) => r.id)).toEqual(['m1', 'm2']);
    const [first] = records;
    const change = store.listTransactions(ALICE, {
      resolved: store.resolveFilter(ALICE, {}), order: 'ingest', limit: 10, text: false, changes: true,
    } as never).rows[0].changes!;
    expect(first.transaction).toMatchObject({ seq: 1, values: change[0].new_values });
    expect(records[1].transaction).toBeNull();
    expect(records[1].unreadable).toBe(false);
    store.close();
  });

  it('rereadValues finds what a re-read would change', () => {
    const { store, publish, rows } = setup();
    publish(ALICE, 'm1', 1, read);
    const before = rows()[0].transaction!.values;
    expect(store.rereadValues(ALICE, before, { facts: { ...facts, amount: 200 }, account, reversal: false }, 'THB'))
      .toMatchObject({ amount: 200, state: before.state });
    expect(store.rereadValues(ALICE, before, read, 'THB')).toBeNull();
    expect(store.rereadValues(ALICE, { ...before, state: 'checked' }, { facts: { ...facts, amount: 200 }, account, reversal: false }, 'THB'))
      .toBeNull();
    const usd = { facts: { ...facts, currency: 'USD' }, account, reversal: false };
    store.publishRefresh(ALICE, [], [], [], [{ date: facts.date, currency: 'USD', rate: 33 }]);
    publish(ALICE, 'm2', 2, usd);
    expect(store.rereadValues(ALICE, rows()[1].transaction!.values, usd, 'THB')).toBeNull();
    store.close();
  });

  it('a re-read leaves the balance of a checked transaction alone', () => {
    const { store, publish, rows } = setup();
    const balanced = (balance: string) => ({ facts, account: { amount: null, currency: 'THB', balance }, reversal: false });
    publish(ALICE, 'm1', 1, balanced('10'));
    const db = (store as unknown as { database: import('better-sqlite3').Database }).database;
    db.prepare("UPDATE ledger_transactions SET state = 'checked'").run();
    const record = (db.prepare('SELECT id FROM ledger_messages WHERE message_id = ?').pluck().get('m1')) as number;
    publish(ALICE, 'm1', 1, balanced('20'), record);
    expect(db.prepare('SELECT balance, balance_currency FROM ledger_transactions').get())
      .toEqual({ balance: '10', balance_currency: 'THB' });
    expect(rows()[0].transaction!.values.state).toBe('checked');
    store.close();
  });

  it('keeps one key per tool', () => {
    const { store, source } = setup();
    store.updateSource(ALICE, 'line', 'c-1', { review_from: '2026-02-01' },
      { idempotencyKey: 'k', requestHash: 'h' });
    const keys = { idempotencyKey: 'k', requestHash: 'h', tool: 'manage_templates' };
    const work = vi.fn(() => ({ n: 1 }));
    expect(store.write(ALICE, keys, work)).toEqual({ n: 1 });
    expect(store.write(ALICE, keys, work)).toEqual({ n: 1 });
    expect(work).toHaveBeenCalledTimes(1);
    expect(store.replayed(ALICE, keys)).toEqual({ n: 1 });
    expect(ledgerError(() => store.replayed(ALICE, { ...keys, requestHash: 'other' })).code).toBe('conflict');
    expect(source.source_id).toBe('c-1');
    store.close();
  });

  it('findOwnSource returns undefined without a ledger and for another owner’s chat', () => {
    const { store } = setup();
    expect(store.findOwnSource('u-none', 'c-1')).toBeUndefined();
    store.addSource(BOB, { provider: 'line', source_id: 'c-2', base_currency: 'THB', owner_timezone: 'UTC' }, {});
    expect(store.findOwnSource(ALICE, 'c-2')).toBeUndefined();
    expect(store.findOwnSource(ALICE, 'c-1')!.source_id).toBe('c-1');
    store.close();
  });
});

describe('LedgerStore investigations', () => {
  const facts = {
    amount: 100, currency: 'THB', direction: 'out' as const, date: '2026-01-05', occurred_at: null,
    account_identifier: null, merchant_code: null,
  };
  function setup() {
    const store = makeStore();
    store.addSource(ALICE, {
      provider: 'line', source_id: 'c-1', base_currency: 'THB', owner_timezone: 'UTC', review_from: '2026-03-01',
    }, {});
    const [source] = store.listSources(ALICE).sources;
    const message = (id: string): IngestOutcome => ({
      source, message: { id, createdAtMs: 1, text: 'PAY', imported: false }, record: null, possibleDuplicates: [],
      result: { facts, account: { amount: null, currency: null, balance: null }, reversal: false },
    });
    store.publishRefresh(ALICE, [], [message('m1'), message('m2')], [], [], []);
    const db = (store as unknown as { db: Database.Database }).db;
    const [first, second] = db.prepare('SELECT id FROM ledger_transactions ORDER BY seq').pluck().all() as string[];
    db.prepare(`UPDATE ledger_transactions SET state = 'checked'`).run();
    const investigate = (transaction: string): void => {
      db.prepare(`
        INSERT INTO ledger_investigations (id, owner, transaction_id, reason, evidence, message_id, opened_at, opened_by)
        VALUES ('i-' || ?, ?, ?, 'The bill differs.', 'Statement', 'm1', 5, 'agent')
      `).run(transaction, ALICE, transaction);
    };
    const resolve = (): void => {
      db.prepare("UPDATE ledger_investigations SET outcome = 'confirmed', resolved_at = 6").run();
    };
    const list = (filter: object) => store.listTransactions(ALICE, {
      resolved: store.resolveFilter(ALICE, filter as never), order: 'ingest', limit: 10, text: false, changes: false,
    } as never).rows;
    const ids = (filter: object) => list(filter).map(({ id }) => id);
    return { store, db, first, second, investigate, resolve, list, ids };
  }

  it('shows an open investigation and finds it by the filter and the review', () => {
    const { store, first, second, investigate, list, ids } = setup();
    const before = list({})[0];
    investigate(first);
    expect(ids({ under_investigation: true })).toEqual([first]);
    expect(ids({ under_investigation: false })).toEqual([second]);
    expect(ids({ needs_review: true })).toEqual([first]);
    expect(ids({ needs_review: false })).toEqual([second]);
    const [row, other] = list({});
    expect(row.investigation).toEqual({
      investigation_id: `i-${first}`, revision: 1, statement_id: null, entry_id: null, reason: 'The bill differs.',
      evidence: 'Statement', message_id: 'm1', opened_at: 5, opened_by: 'agent',
    });
    expect(other.investigation).toBeNull();
    expect({ ...row, investigation: null, needs_review: false }).toEqual(before);
    store.close();
  });

  it('leaves a hidden or marked row under investigation to the review list', () => {
    const { store, db, first, second, investigate, ids } = setup();
    investigate(first);
    db.prepare('UPDATE ledger_transactions SET hidden = 1 WHERE id = ?').run(first);
    expect(ids({ needs_review: true })).toEqual([first]);
    expect(ids({ under_investigation: true })).toEqual([]);
    expect(ids({ under_investigation: true, hidden: true })).toEqual([first]);
    db.prepare('UPDATE ledger_transactions SET hidden = 0, duplicate_of = ? WHERE id = ?').run(second, first);
    expect(ids({ needs_review: true })).toEqual([first]);
    store.close();
  });

  it('takes a resolved row out of the row, the filter and the review', () => {
    const { store, first, investigate, resolve, list, ids } = setup();
    investigate(first);
    resolve();
    expect(ids({ under_investigation: true })).toEqual([]);
    expect(ids({ needs_review: true })).toEqual([]);
    expect(list({})[0].investigation).toBeNull();
    store.close();
  });
});
