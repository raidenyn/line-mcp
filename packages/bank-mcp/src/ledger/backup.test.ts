import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';
import { LEDGER_SCHEMA_STEPS, applySchemaSteps } from './schema';
import { LedgerStore } from './ledger-store';

const NOW = Date.parse('2026-05-31T12:00:00Z');
const FIRST = 'bank.db.before-step-14';

let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ledger-backup-'));
  path = join(dir, 'bank.db');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const open = (): void => new LedgerStore(path, { now: () => NOW }).close();

const files = (): string[] => readdirSync(dir).filter((name) => !/-(wal|shm)$/.test(name)).sort();

/** A ledger with one transaction, as the release before stores it. */
function previous(): void {
  const db = new Database(path);
  applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 13), NOW);
  db.exec(`
    INSERT INTO ledger_owners (owner, base_currency, timezone, revision, created_at, updated_at)
    VALUES ('u-alice', 'THB', 'Asia/Bangkok', 1, ${NOW}, ${NOW});
    INSERT INTO ledger_sources (id, owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
    VALUES (1, 'u-alice', 'line', 'c-1', 'c-1', '2026-02-28', 1, ${NOW}, ${NOW});
    INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, base_amount)
    VALUES ('t-1', 'u-alice', 1, 1, ${NOW}, 100, 'THB', 'out', '2026-05-30', 'unidentified', 100);
  `);
  db.close();
}

function inspect(file: string): { steps: number; rows: unknown[]; columns: string[]; integrity: unknown } {
  const db = new Database(file, { readonly: true });
  try {
    return {
      steps: db.prepare('SELECT COUNT(*) FROM ledger_schema_steps').pluck().get() as number,
      rows: db.prepare('SELECT id FROM ledger_transactions').pluck().all(),
      columns: db.prepare("SELECT name FROM pragma_table_info('ledger_transactions')").pluck().all() as string[],
      integrity: db.pragma('integrity_check', { simple: true }),
    };
  } finally {
    db.close();
  }
}

describe('the copy before a schema step', () => {
  it('copies a ledger before a pending step', () => {
    previous();
    open();
    open();
    expect(files()).toEqual(['bank.db', FIRST]);
    const copy = inspect(join(dir, FIRST));
    expect(copy).toMatchObject({ steps: 13, rows: ['t-1'], integrity: 'ok' });
    expect(copy.columns).not.toContain('origin');
    expect(inspect(path)).toMatchObject({ steps: 26, rows: ['t-1'] });
  });

  it('copies a ledger of step 14 as before-step-15', () => {
    const db = new Database(path);
    applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 14), NOW);
    db.close();
    open();
    open();
    expect(files()).toEqual(['bank.db', 'bank.db.before-step-15']);
    const copy = new Database(join(dir, 'bank.db.before-step-15'), { readonly: true });
    try {
      expect(copy.prepare('SELECT COUNT(*) FROM ledger_schema_steps').pluck().get()).toBe(14);
    } finally {
      copy.close();
    }
  });

  it('copies a ledger of step 15 as before-step-16', () => {
    const db = new Database(path);
    applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 15), NOW);
    db.close();
    open();
    open();
    expect(files()).toEqual(['bank.db', 'bank.db.before-step-16']);
    const copy = new Database(join(dir, 'bank.db.before-step-16'), { readonly: true });
    try {
      expect(copy.prepare('SELECT COUNT(*) FROM ledger_schema_steps').pluck().get()).toBe(15);
    } finally {
      copy.close();
    }
  });

  it('copies a ledger of step 16 as before-step-17', () => {
    const db = new Database(path);
    applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 16), NOW);
    db.close();
    open();
    open();
    expect(files()).toEqual(['bank.db', 'bank.db.before-step-17']);
    const copy = new Database(join(dir, 'bank.db.before-step-17'), { readonly: true });
    try {
      expect(copy.prepare('SELECT COUNT(*) FROM ledger_schema_steps').pluck().get()).toBe(16);
    } finally {
      copy.close();
    }
  });

  it('copies a ledger of step 17 as before-step-18', () => {
    const db = new Database(path);
    applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 17), NOW);
    db.close();
    open();
    open();
    expect(files()).toEqual(['bank.db', 'bank.db.before-step-18']);
  });

  it('copies a ledger of step 18 as before-step-19', () => {
    const db = new Database(path);
    applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 18), NOW);
    db.close();
    open();
    open();
    expect(files()).toEqual(['bank.db', 'bank.db.before-step-19']);
  });

  it('copies a ledger of step 19 as before-step-20', () => {
    const db = new Database(path);
    applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 19), NOW);
    db.close();
    open();
    open();
    expect(files()).toEqual(['bank.db', 'bank.db.before-step-20']);
  });

  it('copies a ledger of step 20 as before-step-21', () => {
    const db = new Database(path);
    applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 20), NOW);
    db.close();
    open();
    open();
    expect(files()).toEqual(['bank.db', 'bank.db.before-step-21']);
  });

  it('copies a ledger of step 21 as before-step-22', () => {
    const db = new Database(path);
    applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 21), NOW);
    db.close();
    open();
    open();
    expect(files()).toEqual(['bank.db', 'bank.db.before-step-22']);
  });

  it('copies a ledger of step 22 as before-step-23', () => {
    const db = new Database(path);
    applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 22), NOW);
    db.close();
    open();
    open();
    expect(files()).toEqual(['bank.db', 'bank.db.before-step-23']);
  });

  it('copies a ledger of step 23 as before-step-24', () => {
    const db = new Database(path);
    applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 23), NOW);
    db.close();
    open();
    open();
    expect(files()).toEqual(['bank.db', 'bank.db.before-step-24']);
  });

  it('copies nothing for a new or a current ledger, or in memory', () => {
    open();
    open();
    new LedgerStore(':memory:').close();
    expect(files()).toEqual(['bank.db']);
  });

  it('copies a ledger of step 24 as before-step-25', () => {
    const db = new Database(path);
    applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 24), NOW);
    db.close();
    open();
    open();
    expect(files()).toEqual(['bank.db', 'bank.db.before-step-25']);
    expect(inspect(join(dir, 'bank.db.before-step-25'))).toMatchObject({ steps: 24, integrity: 'ok' });
  });

  it('copies a ledger of step 25 as before-step-26', () => {
    const db = new Database(path);
    applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 25), NOW);
    db.close();
    open();
    open();
    expect(files()).toEqual(['bank.db', 'bank.db.before-step-26']);
    expect(inspect(join(dir, 'bank.db.before-step-26'))).toMatchObject({ steps: 25, integrity: 'ok' });
  });

  it.each([0o600, 0o640])('gives the copy the mode %s of the ledger', (mode) => {
    previous();
    chmodSync(path, mode);
    const umask = process.umask(0);
    try {
      open();
    } finally {
      process.umask(umask);
    }
    expect(statSync(join(dir, FIRST)).mode & 0o777).toBe(mode);
  });

  it('never overwrites a copy', () => {
    previous();
    open();
    const first = readFileSync(join(dir, FIRST));
    copyFileSync(join(dir, FIRST), path);
    open();
    expect(readFileSync(join(dir, FIRST)).equals(first)).toBe(true);
    expect(files()).toEqual(['bank.db', FIRST, `${FIRST}.2`]);
    copyFileSync(join(dir, FIRST), path);
    open();
    expect(files()).toEqual(['bank.db', FIRST, `${FIRST}.2`, `${FIRST}.3`]);
  });

  it('does not start without a copy', () => {
    previous();
    mkdirSync(join(dir, 'bank.db.before-step.tmp'));
    writeFileSync(join(dir, 'bank.db.before-step.tmp', 'kept'), 'x');
    expect(open).toThrow();
    expect(existsSync(join(dir, FIRST))).toBe(false);
    expect(inspect(path)).toMatchObject({ steps: 13, rows: ['t-1'] });
  });

  it('removes its own copy when a step fails', () => {
    previous();
    writeFileSync(join(dir, FIRST), 'earlier');
    const steps = [...LEDGER_SCHEMA_STEPS.slice(0, 13), { step: 14, sql: 'NOT SQL' }];
    expect(() => new LedgerStore(path, { steps })).toThrow(/syntax/);
    expect(files()).toEqual(['bank.db', FIRST]);
    expect(readFileSync(join(dir, FIRST), 'utf8')).toBe('earlier');
    expect(inspect(path)).toMatchObject({ steps: 13 });
  });

  it('replaces a partial copy of an interrupted start', () => {
    previous();
    writeFileSync(join(dir, 'bank.db.before-step.tmp'), 'half');
    open();
    expect(files()).toEqual(['bank.db', FIRST]);
    expect(inspect(join(dir, FIRST))).toMatchObject({ steps: 13, integrity: 'ok' });
  });
});
