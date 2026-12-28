import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';
import { RegexExecutionError, type RegexErrorCode, type RegexExecutorPort, type RegexMatch } from '../regex-executor';
import { TemplateStore } from '../template-store';
import { LedgerStore } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';
import type { RateLookup } from './rates';
import { LedgerRefresher, type SourceRefresh } from './refresh';
import type { SourceError, SourceMessage, SourcePort } from './source-port';

const START = Date.parse('2026-06-01T03:00:00Z');
const OWNER = 'u-owner';
const TEMPLATE = {
  name: 'pay',
  pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+)(?: at (?<merchant>[^|]+))?(?:\\| (?<account>\\S+))?',
  amount_sign: 'debit' as const,
};

/** Runs patterns in-process; `failing` texts throw, and `calls` records every text tried. */
class FakeRegex implements RegexExecutorPort {
  readonly failing = new Map<string, RegexErrorCode>();
  readonly calls: string[] = [];
  validate(): Promise<void> { return Promise.resolve(); }
  test(): Promise<boolean> { return Promise.resolve(false); }
  exec(pattern: string, flags: string, subject: string): Promise<RegexMatch | null> {
    this.calls.push(subject);
    const code = this.failing.get(subject);
    if (code) return Promise.reject(new RegexExecutionError(code, 'test', pattern, 'x'));
    const match = new RegExp(pattern, flags).exec(subject);
    return Promise.resolve(match && { match: match[0], groups: match.groups });
  }
}

let dir: string;
let dbPath: string;
let db: Database.Database;
let store: LedgerStore;
let now: number;
let templates: TemplateStore;
let regex: FakeRegex;
let stored: Map<string, SourceMessage[]>;
let failures: Map<string, SourceError>;
let logged: string[];
/** The rates the lookup knows, by `"date currency"`, and what it was asked. */
let quotes: Map<string, number>;
let asked: unknown[][];
let lookup: RateLookup;
let refresher: LedgerRefresher;

const port: SourcePort = {
  catchUp: (source) => {
    const error = failures.get(source.source_id);
    return Promise.resolve(error ? { ok: false, error } : { ok: true, messages: [], caughtUpAt: now });
  },
  fetchRange: (source) => Promise.resolve({ ok: true, messages: stored.get(source.source_id) ?? [], reachedStart: true }),
  read: (source) => stored.get(source.source_id) ?? [],
};

function message(id: string, text: string, createdAtMs = START - 1000): SourceMessage {
  return { id, text, createdAtMs, imported: id.startsWith('export-') };
}

function addSource(sourceId: string, owner = OWNER): void {
  store.addSource(owner, { provider: 'line', source_id: sourceId, base_currency: 'THB', owner_timezone: 'Asia/Bangkok' }, {});
}

const makeRefresher = (): LedgerRefresher => new LedgerRefresher({
  store, openPort: () => port, templates, regex, rates: (...args) => lookup(...args), log: (line) => logged.push(line),
});

function refresh(owner = OWNER): Promise<SourceRefresh[]> {
  return refresher.refresh(owner, store.listSources(owner).sources);
}

interface TransactionRow { id: string; owner: string; seq: number; amount: number; direction: string; state: string }
const transactions = (): TransactionRow[] =>
  db.prepare('SELECT * FROM ledger_transactions ORDER BY owner, seq').all() as TransactionRow[];
const messages = (): Array<{ message_id: string; transaction_id: string | null; read_failed_at: number | null; imported: number }> =>
  db.prepare('SELECT * FROM ledger_messages ORDER BY id').all() as ReturnType<typeof messages>;
const failedIds = (): string[] =>
  messages().filter((row) => row.read_failed_at !== null).map((row) => row.message_id);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ledger-refresh-'));
  dbPath = join(dir, 'bank.db');
  now = START;
  store = new LedgerStore(dbPath, { steps: FINISHED_SCHEMA, now: () => now });
  db = new Database(dbPath);
  templates = new TemplateStore(join(dir, 'templates'));
  regex = new FakeRegex();
  stored = new Map();
  failures = new Map();
  logged = [];
  quotes = new Map();
  asked = [];
  lookup = (date, from, to, signal) => {
    asked.push([date, from, to, signal]);
    return Promise.resolve(quotes.get(`${date} ${from}`) ?? null);
  };
  refresher = makeRefresher();
  addSource('c-1');
  templates.upsert('c-1', TEMPLATE);
});

afterEach(() => {
  db.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('refresh: ingest', () => {
  it('stores each readable message once, with its facts and a change entry', async () => {
    stored.set('c-1', [message('m1', 'PAY 1,234.50 THB at  7-11   BANGKOK | x12'), message('m2', 'hello')]);
    expect(await refresh()).toEqual([
      { provider: 'line', source_id: 'c-1', last_caught_up_at: START, error: null, failed_reads: 0 },
    ]);
    const facts = {
      amount: 123450, currency: 'THB', direction: 'out', date: '2026-06-01', occurred_at: START - 1000,
      account_identifier: 'x12', merchant_code: '7-11 BANGKOK',
    };
    const first = transactions();
    expect(first).toEqual([expect.objectContaining({
      ...facts, owner: OWNER, seq: 1, first_seen_at: START, state: 'unidentified', merchant_id: null, category_id: null,
      reversal: 0, refunded: 0, duplicate_of: null,
    })]);
    expect(messages()).toEqual([
      expect.objectContaining({ message_id: 'm1', transaction_id: first[0].id, created_at_ms: START - 1000 }),
      expect.objectContaining({ message_id: 'm2', transaction_id: null, read_failed_at: null, text: 'hello' }),
    ]);
    const changes = db.prepare('SELECT * FROM ledger_changes').all() as Array<{ new_values: string }>;
    expect(changes).toEqual([expect.objectContaining({ transaction_id: first[0].id, kind: 'new', at: START, old_values: null })]);
    expect(JSON.parse(changes[0].new_values)).toEqual({ ...facts, state: 'unidentified', reversal: false, base_amount: 123450, fx_rate: null });

    regex.calls.length = 0;
    await refresh();
    expect(transactions()).toEqual(first);
    expect(messages()).toHaveLength(2);
    expect(regex.calls).toEqual([]);
  });

  it('takes direction from the sign, then the template, and applies aliases', async () => {
    templates.upsertAlias('c-1', 'บาท', 'THB');
    stored.set('c-1', [message('m1', 'PAY 100.00 บาท', 1), message('m2', 'PAY +50.00 thb', 2), message('m3', 'PAY N/A THB', 3)]);
    await refresh();
    expect(transactions()).toEqual([
      expect.objectContaining({ amount: 10000, currency: 'THB', direction: 'out' }),
      expect.objectContaining({ amount: 5000, currency: 'THB', direction: 'in' }),
    ]);
    expect(messages()[2]).toMatchObject({ message_id: 'm3', transaction_id: null, read_failed_at: null });
  });

  it('numbers by message time within a refresh, and a late message last', async () => {
    stored.set('c-1', [message('b', 'PAY 2 THB', 200), message('a', 'PAY 1 THB', 100)]);
    await refresh();
    stored.get('c-1')!.push(message('c', 'PAY 3 THB', 50));
    await refresh();
    expect(transactions().map((row) => [row.seq, row.amount])).toEqual([[1, 100], [2, 200], [3, 300]]);
  });

  it('keeps two owners of one chat apart', async () => {
    addSource('c-1', 'u-other');
    stored.set('c-1', [message('m1', 'PAY 1 THB')]);
    await refresh();
    await refresh('u-other');
    const rows = transactions();
    expect(rows.map((row) => [row.owner, row.seq])).toEqual([['u-other', 1], [OWNER, 1]]);
    expect(rows[0].id).not.toBe(rows[1].id);
    const [source] = store.listSources(OWNER).sources;
    expect(store.transactionCounts(OWNER, source)).toEqual({ open: 1, needs_review: 1, proposed_corrections: 0 });
  });

  it('keeps stored dates when the timezone changes later', async () => {
    stored.set('c-1', [message('m1', 'PAY 1 THB')]);
    await refresh();
    const before = transactions();
    store.updateSource(OWNER, 'line', 'c-1', { timezone: 'America/New_York' }, {});
    await refresh();
    expect(transactions()).toEqual(before);
  });
});

describe('refresh: fetch', () => {
  it('goes on after a failed fetch and still reads what is stored', async () => {
    addSource('c-2');
    templates.upsert('c-2', TEMPLATE);
    failures.set('c-1', { code: 'session_expired', message: 'expired' });
    stored.set('c-1', [message('export-1', 'PAY 1 THB')]);
    stored.set('c-2', [message('m2', 'PAY 2 THB')]);
    expect(await refresh()).toEqual([
      { provider: 'line', source_id: 'c-1', last_caught_up_at: null, error: { code: 'session_expired', message: 'expired' }, failed_reads: 0 },
      { provider: 'line', source_id: 'c-2', last_caught_up_at: START, error: null, failed_reads: 0 },
    ]);
    expect(transactions()).toHaveLength(2);
    expect(messages().map((row) => [row.message_id, row.imported])).toEqual([['export-1', 1], ['m2', 0]]);
    expect(logged).toEqual(['ledger source 1: catch-up failed (session_expired)']);
  });

  it('keeps a later catch-up time unless it is in the future, and never the revision', async () => {
    const [before] = store.listSources(OWNER).sources;
    const publish = (at: number): number | null => {
      store.publishRefresh(OWNER, [{ source: before, at }], []);
      return store.listSources(OWNER).sources[0].last_caught_up_at;
    };
    expect(publish(START - 100)).toBe(START - 100);
    expect(publish(START - 200)).toBe(START - 100);
    now = START - 1000;
    expect(publish(START - 1000)).toBe(START - 1000);
    expect(store.listSources(OWNER).sources[0]).toEqual({ ...before, last_caught_up_at: START - 1000 });
  });
});

describe('refresh: publish whole', () => {
  it('leaves nothing behind when the write fails half way', async () => {
    addSource('c-2');
    templates.upsert('c-2', TEMPLATE);
    stored.set('c-1', [message('m1', 'PAY 1 THB', 1)]);
    stored.set('c-2', [message('m2', 'PAY 2 THB', 2)]);
    db.exec(`CREATE TRIGGER fail_second BEFORE INSERT ON ledger_changes
      WHEN (SELECT COUNT(*) FROM ledger_changes) = 1 BEGIN SELECT RAISE(ABORT, 'injected'); END`);
    await expect(refresh()).rejects.toThrow('injected');
    expect(transactions()).toEqual([]);
    expect(messages()).toEqual([]);
    expect(db.prepare('SELECT * FROM ledger_changes').all()).toEqual([]);
    expect(store.listSources(OWNER).sources.map((source) => source.last_caught_up_at)).toEqual([null, null]);

    db.exec('DROP TRIGGER fail_second');
    await refresh();
    expect(transactions()).toHaveLength(2);
  });

  it('stores a message once when two refreshes overlap', async () => {
    stored.set('c-1', [message('m1', 'PAY 1 THB')]);
    await Promise.all([refresh(), refresh()]);
    expect(transactions()).toHaveLength(1);
    expect(messages()).toHaveLength(1);
  });
});

describe('refresh: failed reads', () => {
  it('records a failure without trying later templates, and reads it later', async () => {
    templates.upsert('c-1', { ...TEMPLATE, name: 'second' });
    stored.set('c-1', [message('m1', 'PAY 1 THB')]);
    regex.failing.set('PAY 1 THB', 'timeout');
    expect((await refresh())[0].failed_reads).toBe(1);
    expect(regex.calls).toEqual(['PAY 1 THB']);
    expect(failedIds()).toEqual(['m1']);
    expect(transactions()).toEqual([]);

    regex.failing.clear();
    await Promise.all([refresh(), refresh()]);
    expect(failedIds()).toEqual([]);
    expect(transactions()).toHaveLength(1);
    expect(messages()).toEqual([expect.objectContaining({ transaction_id: transactions()[0].id })]);
  });

  it('clears the mark when the retry finds no template', async () => {
    stored.set('c-1', [message('m1', 'PAY 1 THB')]);
    regex.failing.set('PAY 1 THB', 'timeout');
    await refresh();
    templates.delete('c-1', TEMPLATE.name);
    await refresh();
    expect(messages()).toEqual([expect.objectContaining({ transaction_id: null, read_failed_at: null })]);
  });

  it('stops after five failures in a row, goes on next time, and lets retries take turns', async () => {
    const all = Array.from({ length: 7 }, (_, index) => message(`m${index}`, `PAY ${index} THB`, index + 1));
    for (const { text } of all) regex.failing.set(text, 'timeout');
    stored.set('c-1', all.slice(0, 6));
    await refresh();
    expect(messages().map((row) => row.message_id)).toEqual(['m0', 'm1', 'm2', 'm3', 'm4']);

    now += 1000;
    stored.set('c-1', all);
    regex.calls.length = 0;
    await refresh();
    // The two never-tried messages come first, then retries until five failed in a row.
    expect(regex.calls).toEqual(['PAY 5 THB', 'PAY 6 THB', 'PAY 0 THB', 'PAY 1 THB', 'PAY 2 THB']);

    now += 1000;
    regex.calls.length = 0;
    await refresh();
    expect(regex.calls.slice(0, 2)).toEqual(['PAY 3 THB', 'PAY 4 THB']);
    expect(regex.calls).toHaveLength(5);
  });

  it('retries at most five recorded failures, also when they succeed', async () => {
    const all = Array.from({ length: 7 }, (_, index) => message(`m${index}`, `PAY ${index + 1} THB`, index + 1));
    for (const { text } of all) regex.failing.set(text, 'timeout');
    stored.set('c-1', all);
    await refresh();
    await refresh();
    expect(failedIds()).toHaveLength(7);
    regex.failing.clear();
    await refresh();
    expect(transactions()).toHaveLength(5);
    expect(failedIds()).toHaveLength(2);
  });

  it('reads a new message although five old ones always fail', async () => {
    const old = Array.from({ length: 5 }, (_, index) => message(`m${index}`, `PAY ${index} THB`, index + 1));
    for (const { text } of old) regex.failing.set(text, 'timeout');
    stored.set('c-1', old);
    await refresh();
    stored.get('c-1')!.push(message('new', 'PAY 9 THB', 9));
    await refresh();
    expect(transactions()).toEqual([expect.objectContaining({ amount: 900 })]);
  });

  it('writes nothing when the executor was closed', async () => {
    stored.set('c-1', [message('m1', 'PAY 1 THB', 1), message('m2', 'PAY 2 THB', 2)]);
    regex.failing.set('PAY 2 THB', 'closed');
    await expect(refresh()).rejects.toThrow(RegexExecutionError);
    expect(messages()).toEqual([]);
    expect(store.listSources(OWNER).sources[0].last_caught_up_at).toBeNull();
  });

  it('skips a source whose templates cannot be loaded, and logs nothing private', async () => {
    addSource('c-2');
    writeFileSync(join(dir, 'templates', 'c-2.json'), '{ "private content');
    stored.set('c-1', [message('m1', 'PAY 1 THB', 1), message('m2', 'PAY 2 THB', 2), message('m3', 'PAY 3 THB', 3)]);
    stored.set('c-2', [message('m4', 'PAY 4 THB')]);
    regex.failing.set('PAY 1 THB', 'timeout').set('PAY 2 THB', 'timeout');
    await refresh();
    expect(messages().map((row) => row.message_id)).toEqual(['m1', 'm2', 'm3']);
    expect(transactions()).toHaveLength(1);
    expect(logged).toEqual([
      'ledger source 1: 2 message(s) could not be read',
      'ledger source 2: templates could not be loaded',
    ]);
  });
});

/** From when on the last refresh of the source left messages unread. */
const unreadSince = (): number | null => db.prepare('SELECT unread_since FROM ledger_sources WHERE source_id = ?')
  .pluck().get('c-1') as number | null;

describe('refresh: messages left unread', () => {
  it('keeps the time of the oldest message it did not reach', async () => {
    const all = Array.from({ length: 7 }, (_, index) => message(`m${index}`, `PAY ${index} THB`, index + 1));
    for (const { text } of all) regex.failing.set(text, 'timeout');
    stored.set('c-1', all);
    await refresh();
    expect(unreadSince()).toBe(6);
    regex.failing.clear();
    await refresh();
    await refresh();
    expect(unreadSince()).toBeNull();
  });

  it('counts everything as unread when the templates cannot be loaded', async () => {
    writeFileSync(join(dir, 'templates', 'c-1.json'), '{ broken');
    stored.set('c-1', [message('m1', 'PAY 1 THB', 1)]);
    await refresh();
    expect(unreadSince()).toBe(0);
    rmSync(join(dir, 'templates', 'c-1.json'));
    templates.upsert('c-1', TEMPLATE);
    await refresh();
    expect(unreadSince()).toBeNull();
  });

  it('leaves nothing unread when it reads all, also with a failed read', async () => {
    stored.set('c-1', [message('m1', 'PAY 1 THB', 1), message('m2', 'PAY 2 THB', 2)]);
    regex.failing.set('PAY 1 THB', 'timeout');
    await refresh();
    expect(failedIds()).toEqual(['m1']);
    expect(unreadSince()).toBeNull();
  });
});

/** The values of a transaction that a re-read may replace. */
interface FactsRow { id: string; seq: number; amount: number; occurred_at: number | null; first_seen_at: number; state: string }
const facts = (): FactsRow[] =>
  db.prepare('SELECT id, seq, amount, occurred_at, first_seen_at, state FROM ledger_transactions ORDER BY seq').all() as FactsRow[];
interface ChangeRow { transaction_id: string; kind: string; at: number; old_values: string | null; new_values: string | null }
/** The change log without the `new` entries. */
const changes = (): ChangeRow[] =>
  db.prepare(`SELECT * FROM ledger_changes WHERE kind <> 'new' ORDER BY id`).all() as ChangeRow[];
/** The ids of each message's possible-duplicate group, by message id. */
const groups = (): Record<string, number | null> => Object.fromEntries(
  (db.prepare('SELECT message_id, duplicate_group FROM ledger_messages ORDER BY id').all() as
    Array<{ message_id: string; duplicate_group: number | null }>).map((row) => [row.message_id, row.duplicate_group]),
);
const hold = (...held: SourceMessage[]): void => { stored.set('c-1', held); };

describe('refresh: changed messages', () => {
  it('replaces the facts of an open transaction and logs both sets once', async () => {
    hold(message('m1', 'PAY 1 THB'));
    await refresh();
    const [before] = facts();
    now += 5000;
    hold(message('m1', 'PAY 2.50 THB at SHOP'));
    await refresh();
    await refresh();
    expect(facts()).toEqual([{ ...before, amount: 250 }]);
    const log = changes();
    expect(log).toEqual([expect.objectContaining({ transaction_id: before.id, kind: 'revised', at: now })]);
    expect(JSON.parse(log[0].old_values!)).toMatchObject({ amount: 100, merchant_code: null, state: 'unidentified' });
    expect(JSON.parse(log[0].new_values!)).toMatchObject({ amount: 250, merchant_code: 'SHOP', state: 'unidentified' });
    expect(messages()).toEqual([expect.objectContaining({ message_id: 'm1', text: 'PAY 2.50 THB at SHOP' })]);
  });

  it('reads a message again when only its time changed', async () => {
    hold(message('m1', 'PAY 1 THB', START - 60_000));
    await refresh();
    hold(message('m1', 'PAY 1 THB', START - 1000));
    await refresh();
    expect(facts()).toEqual([expect.objectContaining({ occurred_at: START - 1000 })]);
    expect(changes().map((entry) => entry.kind)).toEqual(['revised']);
  });

  it('logs nothing when the new text gives the same facts', async () => {
    hold(message('m1', 'PAY 1 THB'));
    await refresh();
    const before = facts();
    hold(message('m1', 'Dear customer: PAY 1 THB'));
    await refresh();
    regex.calls.length = 0;
    await refresh();
    expect(facts()).toEqual(before);
    expect(changes()).toEqual([]);
    expect(regex.calls).toEqual([]);
  });

  it('does not take a text that SQLite cannot hold unchanged for a changed one', async () => {
    hold(message('m1', 'PAY 1 THB \ud83d'), message('m2', 'zero \0 byte'));
    await refresh();
    regex.calls.length = 0;
    await refresh();
    expect(regex.calls).toEqual([]);
  });

  it('keeps the last facts when no template reads the new text', async () => {
    hold(message('m1', 'PAY 1 THB'));
    await refresh();
    const before = facts();
    hold(message('m1', 'gone wrong'));
    await refresh();
    await refresh();
    expect(facts()).toEqual(before);
    expect(changes()).toEqual([expect.objectContaining({ transaction_id: before[0].id, kind: 'unreadable', old_values: null, new_values: null })]);
    expect(messages()).toEqual([expect.objectContaining({ transaction_id: before[0].id, text: 'gone wrong' })]);
  });

  it('stores a transaction when a message no template read becomes readable', async () => {
    hold(message('m1', 'hello'));
    await refresh();
    hold(message('m1', 'PAY 1 THB'));
    await refresh();
    expect(facts()).toHaveLength(1);
    expect(messages()).toEqual([expect.objectContaining({ transaction_id: facts()[0].id })]);
    expect(changes()).toEqual([]);
  });

  it('never replaces the facts of a checked transaction', async () => {
    hold(message('m1', 'PAY 1 THB'));
    await refresh();
    db.exec(`UPDATE ledger_transactions SET state = 'checked'`);
    const before = facts();
    hold(message('m1', 'PAY 2 THB'));
    await refresh();
    expect(facts()).toEqual(before);
    expect(changes().map((entry) => entry.kind)).toEqual(['correction_proposed']);
  });

  it('tries a failed re-read again later and keeps the facts until then', async () => {
    hold(message('m1', 'PAY 1 THB'));
    await refresh();
    const before = facts();
    hold(message('m1', 'PAY 2 THB'));
    regex.failing.set('PAY 2 THB', 'timeout');
    expect((await refresh())[0].failed_reads).toBe(1);
    expect((await refresh())[0].failed_reads).toBe(1);
    expect(facts()).toEqual(before);
    expect(changes()).toEqual([]);
    regex.failing.clear();
    // Also when the message has left the cache meanwhile.
    hold();
    expect((await refresh())[0].failed_reads).toBe(0);
    expect(facts()).toEqual([{ ...before[0], amount: 200 }]);
    regex.calls.length = 0;
    await refresh();
    expect(regex.calls).toEqual([]);
  });

  it('reads a failed message once when it changed too', async () => {
    hold(message('m1', 'PAY 1 THB'));
    regex.failing.set('PAY 1 THB', 'timeout');
    await refresh();
    regex.calls.length = 0;
    hold(message('m1', 'PAY 2 THB'));
    await refresh();
    expect(regex.calls).toEqual(['PAY 2 THB']);
    expect(facts()).toEqual([expect.objectContaining({ amount: 200 })]);
    expect(failedIds()).toEqual([]);
  });

  it('reads a changed message in the timezone in effect now', async () => {
    hold(message('m1', 'PAY 1 THB'), message('m2', 'PAY 1 THB', START - 120_000));
    await refresh();
    // 03:00 UTC is 1 June in Bangkok and still 31 May in New York.
    store.updateSource(OWNER, 'line', 'c-1', { timezone: 'America/New_York' }, {});
    hold(message('m1', 'PAY 2 THB'), message('m2', 'PAY 1 THB', START - 120_000));
    await refresh();
    expect(transactions()).toEqual([
      expect.objectContaining({ amount: 100, date: '2026-06-01' }), expect.objectContaining({ amount: 200, date: '2026-05-31' }),
    ]);
  });

  it('reads in the timezone in effect when its own turn comes', async () => {
    const turn = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
    const exec = regex.exec.bind(regex);
    let open = (): void => undefined;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    regex.exec = async (...args) => { await gate; return exec(...args); };
    hold(message('m1', 'PAY 1 THB'));
    const slow = refresh();
    await turn();
    hold(message('m1', 'PAY 1 THB'), message('m2', 'PAY 2 THB'));
    const next = refresh();
    await turn();
    store.updateSource(OWNER, 'line', 'c-1', { timezone: 'America/New_York' }, {});
    open();
    await Promise.all([slow, next]);
    expect(transactions().map((row) => row.date)).toEqual(['2026-06-01', '2026-05-31']);
  });

  it('leaves a changed message as it was when the write fails half way', async () => {
    hold(message('m1', 'PAY 1 THB', 1), message('m2', 'PAY 2 THB', 2));
    await refresh();
    const before = [transactions(), messages()];
    hold(message('m1', 'PAY 3 THB', 1), message('m2', 'PAY 4 THB', 2));
    db.exec(`CREATE TRIGGER fail_second BEFORE INSERT ON ledger_changes
      WHEN (SELECT COUNT(*) FROM ledger_changes) = 3 BEGIN SELECT RAISE(ABORT, 'injected'); END`);
    await expect(refresh()).rejects.toThrow('injected');
    expect([transactions(), messages()]).toEqual(before);
    db.exec('DROP TRIGGER fail_second');
    await refresh();
    expect(transactions().map((row) => row.amount)).toEqual([300, 400]);
  });

  it('changes nothing for a message that is gone', async () => {
    hold(message('m1', 'PAY 1 THB'), message('export-1', 'PAY 2 THB'));
    await refresh();
    const before = [transactions(), messages(), db.prepare('SELECT * FROM ledger_changes').all()];
    hold();
    await refresh();
    expect([transactions(), messages(), db.prepare('SELECT * FROM ledger_changes').all()]).toEqual(before);
  });
});

describe('refresh: a new id for a known message', () => {
  const MINUTE = Date.parse('2026-06-01T02:30:00Z');
  const imported = (id: string, text = 'PAY 1 THB'): SourceMessage => message(`export-${id}`, text, MINUTE);
  const fetched = (id: string, text = 'PAY 1 THB'): SourceMessage => message(id, text, MINUTE + 12_000);

  it('carries the transaction over to the fetched copy and takes its exact time', async () => {
    hold(imported('a'));
    await refresh();
    const [before] = facts();
    hold(fetched('f1'));
    await refresh();
    expect(facts()).toEqual([{ ...before, occurred_at: MINUTE + 12_000 }]);
    expect(messages()).toEqual([expect.objectContaining({
      message_id: 'f1', imported: 0, created_at_ms: MINUTE + 12_000, transaction_id: before.id,
    })]);
    expect(changes().map((entry) => entry.kind)).toEqual(['revised']);
    expect(groups()).toEqual({ f1: null });
  });

  it.each<[string, SourceMessage[], SourceMessage[], string[]]>([
    ['two imported, one of them fetched', [imported('a'), imported('b')], [imported('b'), fetched('f1')], ['export-a', 'export-b', 'f1']],
    ['two imported, both fetched', [imported('a'), imported('b')], [fetched('f1'), fetched('f2')], ['export-a', 'export-b', 'f1', 'f2']],
    ['one imported, two fetched', [imported('a')], [fetched('f1'), fetched('f2')], ['export-a', 'f1', 'f2']],
    ['one imported, a fetched copy next to a known one', [imported('a'), fetched('f1')], [fetched('f1'), fetched('f2')], ['export-a', 'f1', 'f2']],
    ['a fetched one gone, an imported one new', [fetched('f1')], [imported('a')], ['f1', 'export-a']],
    ['a fetched one gone, another fetched one new', [fetched('f1')], [fetched('f2')], ['f1', 'f2']],
    ['an imported and a fetched one gone', [imported('a'), fetched('f1')], [fetched('f2')], ['export-a', 'f1', 'f2']],
  ])('keeps every transaction and flags them: %s', async (_name, first, second, flagged) => {
    hold(...first);
    await refresh();
    const before = facts();
    hold(...second);
    await refresh();
    expect(facts().slice(0, before.length)).toEqual(before);
    expect(facts()).toHaveLength(flagged.length);
    expect(groups()).toEqual(Object.fromEntries(flagged.map((id) => [id, 1])));
    expect(changes()).toEqual([]);
    const after = [facts(), groups()];
    await refresh();
    expect([facts(), groups()]).toEqual(after);
  });

  it.each<[string, SourceMessage[], SourceMessage[]]>([
    ['another text', [imported('a')], [fetched('f1', 'PAY 2 THB')]],
    ['another minute', [imported('a')], [{ ...fetched('f1'), createdAtMs: MINUTE + 60_000 }]],
    ['nothing gone', [fetched('f1')], [fetched('f1'), fetched('f2')]],
  ])('neither carries over nor flags: %s', async (_name, first, second) => {
    hold(...first);
    await refresh();
    hold(...second);
    await refresh();
    expect(facts()).toHaveLength(2);
    expect(Object.values(groups())).toEqual([null, null]);
  });

  it('carries a notice over to the card that LINE serves for it, whose text also names the merchant', async () => {
    hold(imported('a', '[PAY 1 THB]'));
    await refresh();
    const [before] = facts();
    hold(fetched('f1', '[PAY 1 THB]\nรายการ SHOP'));
    await refresh();
    expect(facts()).toEqual([{ ...before, occurred_at: MINUTE + 12_000 }]);
    expect(messages()).toEqual([expect.objectContaining({ message_id: 'f1', imported: 0, transaction_id: before.id })]);
  });

  it('keeps and flags equal notices that were ingested before LINE serves their cards', async () => {
    hold(imported('a', '[PAY 1 THB]'), imported('b', '[PAY 1 THB]'));
    await refresh();
    hold(fetched('f1', '[PAY 1 THB]\nรายการ SHOP'), fetched('f2', '[PAY 1 THB]\nรายการ OTHER'));
    await refresh();
    expect(facts()).toHaveLength(4);
    expect(groups()).toEqual({ 'export-a': 1, 'export-b': 1, f1: 1, f2: 1 });
  });

  it('does not count a known message that now has another text', async () => {
    hold(imported('a'), fetched('f1'));
    await refresh();
    hold(fetched('f1', 'PAY 2 THB'), fetched('f2'));
    await refresh();
    expect(messages().map((row) => row.message_id)).toEqual(['f2', 'f1']);
    expect(facts().map((row) => row.amount).sort()).toEqual([100, 200]);
  });

  it('adds a later copy to the same group', async () => {
    hold(imported('a'), imported('b'));
    await refresh();
    hold(imported('b'), fetched('f1'));
    await refresh();
    hold(fetched('f1'), fetched('f2'));
    await refresh();
    expect(groups()).toEqual({ 'export-a': 1, 'export-b': 1, f1: 1, f2: 1 });
    expect(facts()).toHaveLength(4);
  });

  it('flags a copy that the failure limit left for the next refresh', async () => {
    hold(imported('a'));
    await refresh();
    const failing = Array.from({ length: 5 }, (_, index) => message(`x${index}`, `PAY ${index} USD`, index));
    for (const { text } of failing) regex.failing.set(text, 'timeout');
    hold(...failing, fetched('f1'), fetched('f2'));
    await refresh();
    expect(facts()).toHaveLength(1);
    await refresh();
    expect(facts()).toHaveLength(3);
    expect(groups()).toMatchObject({ 'export-a': 1, f1: 1, f2: 1 });
  });

  it('carries over for each owner of a chat on their own', async () => {
    addSource('c-1', 'u-other');
    hold(imported('a'));
    await refresh();
    await refresh('u-other');
    const before = transactions().map((row) => row.id);
    hold(fetched('f1'));
    await refresh();
    expect(messages().map((row) => row.message_id)).toEqual(['f1', 'export-a']);
    await refresh('u-other');
    expect(messages().map((row) => row.message_id)).toEqual(['f1', 'f1']);
    expect(transactions().map((row) => row.id)).toEqual(before);
  });

  it('carries the record over when nothing had read it', async () => {
    hold(imported('a', 'hello'));
    await refresh();
    hold(fetched('f1', 'hello'));
    await refresh();
    expect(messages()).toEqual([expect.objectContaining({ message_id: 'f1', imported: 0, transaction_id: null })]);
  });

  it('carries over once when the fetched copy arrives during a slow refresh', async () => {
    const turn = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
    const exec = regex.exec.bind(regex);
    let open = (): void => undefined;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    regex.exec = async (...args) => { await gate; return exec(...args); };
    hold(imported('a'));
    const slow = refresh();
    await turn();
    hold(fetched('f1'));
    const next = refresh();
    await turn();
    open();
    await Promise.all([slow, next]);
    expect(messages().map((row) => row.message_id)).toEqual(['f1']);
    expect(facts()).toHaveLength(1);
  });
});

describe('refresh: base amount', () => {
  /** A template that also reads the amount and currency of the account, and the balance. */
  const FULL = {
    name: 'pay',
    pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+)(?: =(?<amount>\\S+) (?<currency>\\S+))?(?: bal (?<balance>\\S+))?(?: at (?<merchant>\\S+))?',
    amount_sign: 'debit' as const,
  };
  const DAY = '2026-06-01';
  const HALF_HOUR = 30 * 60_000;
  interface Valued { amount: number; currency: string; base_amount: number | null; fx_rate: number | null }
  const valued = (): Valued[] => db.prepare(
    'SELECT amount, currency, base_amount, fx_rate FROM ledger_transactions ORDER BY owner, seq',
  ).all() as Valued[];
  const whole = (): object[] => db.prepare('SELECT * FROM ledger_transactions ORDER BY owner, seq').all() as object[];
  const kinds = (): string[] =>
    (db.prepare('SELECT kind FROM ledger_changes ORDER BY id').all() as Array<{ kind: string }>).map((entry) => entry.kind);
  const pairs = (): unknown[][] => asked.map(([date, from, to]) => [date, from, to]);
  const stored_rates = (): object[] =>
    db.prepare('SELECT owner, date, from_currency, to_currency, rate, asked_at FROM ledger_fx_rates ORDER BY owner, from_currency').all() as object[];
  const check = (): void => { db.prepare("UPDATE ledger_transactions SET state = 'checked'").run(); };

  beforeEach(() => { templates.upsert('c-1', FULL); });

  it('converts at the rate of the date and asks once', async () => {
    quotes.set(`${DAY} USD`, 33.835);
    hold(message('m1', 'PAY 10 USD'));
    await refresh();
    store.close();
    store = new LedgerStore(dbPath, { steps: FINISHED_SCHEMA, now: () => now });
    refresher = makeRefresher();
    hold(message('m1', 'PAY 10 USD'), message('m2', 'PAY 10 USD'));
    await refresh();
    const row = { amount: 1000, currency: 'USD', base_amount: 33835, fx_rate: 33.835 };
    expect(valued()).toEqual([row, row]);
    expect(asked).toEqual([[DAY, 'USD', 'THB', expect.any(AbortSignal)]]);
  });

  it('does not ask for the base currency or for a stated amount', async () => {
    hold(message('m1', 'PAY 1 THB', 1), message('m2', 'PAY 10 USD =352 THB', 2));
    await refresh();
    expect(asked).toEqual([]);
    expect(valued().map((row) => [row.base_amount, row.fx_rate])).toEqual([[100, null], [35200, null]]);
  });

  it('asks once for a pair that a new message, a changed one and a stored row need', async () => {
    hold(message('m1', 'PAY 1 USD', START - 3000), message('m2', 'PAY 2 USD', START - 2000));
    await refresh();
    asked.length = 0;
    now += HALF_HOUR;
    hold(message('m1', 'PAY 1 USD', START - 3000), message('m2', 'PAY 3 USD', START - 2000), message('m3', 'PAY 4 USD', START - 1000));
    await refresh();
    expect(pairs()).toEqual([[DAY, 'USD', 'THB']]);
  });

  it('leaves a transaction without a rate unvalued and values it later', async () => {
    hold(message('m1', 'PAY 10 USD'));
    await refresh();
    expect(valued()).toEqual([expect.objectContaining({ base_amount: null, fx_rate: null })]);
    quotes.set(`${DAY} USD`, 33.835);
    asked.length = 0;
    now += HALF_HOUR - 60_000;
    await refresh();
    expect(asked).toEqual([]);
    now += 60_000;
    await refresh();
    expect(asked).toHaveLength(1);
    expect(valued()).toEqual([expect.objectContaining({ base_amount: 33835, fx_rate: 33.835 })]);
    const [entry] = changes();
    expect(changes()).toHaveLength(1);
    expect(entry).toMatchObject({ kind: 'valued', at: now });
    expect(JSON.parse(entry.old_values!)).toMatchObject({ amount: 1000, base_amount: null, fx_rate: null });
    expect(JSON.parse(entry.new_values!)).toMatchObject({ amount: 1000, base_amount: 33835, fx_rate: 33.835 });
  });

  it('values a checked transaction and changes nothing else of it', async () => {
    hold(message('m1', 'PAY 10 USD'));
    await refresh();
    check();
    const [before] = whole();
    quotes.set(`${DAY} USD`, 33.835);
    now += HALF_HOUR;
    await refresh();
    expect(whole()).toEqual([{ ...before, base_amount: 33835, fx_rate: 33.835, revision: 2 }]);
  });

  it('logs only `valued` when the message also changed without other facts', async () => {
    hold(message('m1', 'PAY 10 USD'));
    await refresh();
    quotes.set(`${DAY} USD`, 33.835);
    now += HALF_HOUR;
    hold(message('m1', 'PAY 10.00 USD'));
    await refresh();
    expect(kinds()).toEqual(['new', 'valued']);
  });

  it('follows a changed amount', async () => {
    quotes.set(`${DAY} USD`, 33.835);
    hold(message('m1', 'PAY 10 USD'));
    await refresh();
    hold(message('m1', 'PAY 20 USD'));
    await refresh();
    expect(asked).toHaveLength(1);
    expect(valued()).toEqual([{ amount: 2000, currency: 'USD', base_amount: 67670, fx_rate: 33.835 }]);
    const [entry] = changes();
    expect(entry.kind).toBe('revised');
    expect(JSON.parse(entry.old_values!)).toMatchObject({ base_amount: 33835 });
    expect(JSON.parse(entry.new_values!)).toMatchObject({ base_amount: 67670 });
  });

  it('follows a changed stated amount', async () => {
    hold(message('m1', 'PAY 10 USD =352 THB'));
    await refresh();
    hold(message('m1', 'PAY 10 USD =353 THB'));
    await refresh();
    expect(valued()).toEqual([expect.objectContaining({ base_amount: 35300, fx_rate: null })]);
    expect(kinds()).toEqual(['new', 'revised']);
  });

  it('takes the value away when the new currency has no rate', async () => {
    quotes.set(`${DAY} USD`, 33.835);
    hold(message('m1', 'PAY 10 USD'));
    await refresh();
    hold(message('m1', 'PAY 10 EUR'));
    await refresh();
    expect(valued()).toEqual([{ amount: 1000, currency: 'EUR', base_amount: null, fx_rate: null }]);
    expect(kinds()).toEqual(['new', 'revised']);
  });

  it('keeps the base amount of a checked transaction whose message changed', async () => {
    quotes.set(`${DAY} USD`, 33.835);
    hold(message('m1', 'PAY 10 USD'));
    await refresh();
    check();
    const before = whole();
    hold(message('m1', 'PAY 20 USD'));
    await refresh();
    expect(whole()).toEqual(before);
  });

  it('does not ask for a text that is no currency code', async () => {
    hold(message('m1', 'PAY 10 ฿'));
    await refresh();
    expect(asked).toEqual([]);
    expect(valued()).toEqual([expect.objectContaining({ currency: '฿', base_amount: null })]);
  });

  it('asks again when the last try lies in the future', async () => {
    hold(message('m1', 'PAY 10 USD'));
    await refresh();
    asked.length = 0;
    now -= 86_400_000;
    await refresh();
    expect(asked).toHaveLength(1);
  });

  it('asks for never-tried pairs first', async () => {
    hold(message('m1', 'PAY 10 USD', 1));
    await refresh();
    asked.length = 0;
    now += HALF_HOUR;
    hold(message('m1', 'PAY 10 USD', 1), message('m2', 'PAY 10 EUR', 2));
    await refresh();
    expect(asked.map(([, from]) => from)).toEqual(['EUR', 'USD']);
  });

  it('does not hold up a stop for a lookup that hangs', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => { vi.useRealTimers(); });
    let started!: () => void;
    const hanging = new Promise<void>((resolve) => { started = resolve; });
    lookup = () => {
      started();
      return new Promise(() => undefined);
    };
    hold(message('m1', 'PAY 10 USD'));
    const running = refresh();
    await hanging;
    // No deadline comes, so only the stop can end the wait.
    await refresher.close();
    await running;
    expect(valued()).toEqual([expect.objectContaining({ amount: 1000, base_amount: null })]);
    // A lookup the stop cut off is no miss: the pair is asked for again at once.
    expect(stored_rates()).toEqual([]);
  });

  it('stores a refresh although the lookup throws', async () => {
    lookup = () => Promise.reject(new Error('offline'));
    hold(message('m1', 'PAY 10 USD'));
    await refresh();
    expect(valued()).toEqual([expect.objectContaining({ amount: 1000, base_amount: null })]);
  });

  it('keeps no rate and no value when the write fails', async () => {
    quotes.set(`${DAY} USD`, 33.835);
    hold(message('m1', 'PAY 1 USD', 1), message('m2', 'PAY 2 USD', 2));
    db.exec(`CREATE TRIGGER fail_second BEFORE INSERT ON ledger_changes
      WHEN (SELECT COUNT(*) FROM ledger_changes) = 1 BEGIN SELECT RAISE(ABORT, 'injected'); END`);
    await expect(refresh()).rejects.toThrow('injected');
    expect(whole()).toEqual([]);
    expect(stored_rates()).toEqual([]);
  });

  it('stores rates per owner', async () => {
    addSource('c-1', 'u-other');
    quotes.set(`${DAY} USD`, 33.835);
    hold(message('m1', 'PAY 10 USD'));
    await refresh();
    await refresh('u-other');
    const row = { date: DAY, from_currency: 'USD', to_currency: 'THB', rate: 33.835, asked_at: START };
    expect(stored_rates()).toEqual([{ owner: 'u-other', ...row }, { owner: OWNER, ...row }]);
  });

  it('values only the sources it refreshes', async () => {
    addSource('c-2');
    templates.upsert('c-2', FULL);
    stored.set('c-2', [message('m2', 'PAY 10 EUR')]);
    await refresh();
    asked.length = 0;
    quotes.set(`${DAY} EUR`, 40);
    now += HALF_HOUR;
    const [first] = store.listSources(OWNER).sources;
    await refresher.refresh(OWNER, [first]);
    expect(asked).toEqual([]);
    expect(valued()).toEqual([expect.objectContaining({ currency: 'EUR', base_amount: null })]);
  });
});

describe('refresh: balance cross-check', () => {
  /** Also reads the account, its currency (`=- USD` names it without an amount) and the balance. */
  const FULL = {
    name: 'pay',
    pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+)(?: =(?<amount>\\S+) (?<currency>\\S+))?(?: on (?<account>\\S+))?(?: bal (?<balance>\\S+))?',
    amount_sign: 'debit' as const,
  };
  const MINUTE = START - 3_600_000;
  const thb = (id: string, balance: string, at: number): SourceMessage => message(id, `PAY 100 THB on x12 bal ${balance}`, at);
  /** Two 100 THB steps, which prove that the balances are in THB. */
  const history = [thb('h1', '10100.00', MINUTE - 60_000), thb('h2', '10000.00', MINUTE - 50_000)];
  const usd = (balance: string, at = MINUTE, id = 'u1'): SourceMessage => message(id, `PAY 10 USD on x12 bal ${balance}`, at);
  interface Checked { currency: string; base_amount: number | null; balance_mismatch: number }
  const checked = (): Checked[] => db.prepare(
    `SELECT currency, base_amount, balance_mismatch FROM ledger_transactions WHERE currency = 'USD' ORDER BY seq`,
  ).all() as Checked[];
  const flags = (): number[] => checked().map((row) => row.balance_mismatch);

  beforeEach(() => {
    templates.upsert('c-1', FULL);
    quotes.set('2026-06-01 USD', 33.835);
  });

  it('flags a wide disagreement, also within one refresh', async () => {
    hold(...history, usd('9000.00'));
    await refresh();
    expect(checked()).toEqual([{ currency: 'USD', base_amount: 33835, balance_mismatch: 1 }]);
  });

  it('does not flag a small one', async () => {
    hold(...history, usd('9650.00'));
    await refresh();
    expect(flags()).toEqual([0]);
  });

  it.each([['9000.00', 1], ['9650.00', 0]])('checks a balance of %s by the own amounts of adopted purchases', async (balance, flag) => {
    hold(...history);
    await refresh();
    db.prepare(`UPDATE ledger_transactions
      SET settled_amount = 10000, settled_entry = 'entry', adopted_amount = 300, adopted_currency = 'USD'`).run();
    hold(...history, usd(balance));
    await refresh();
    expect(db.prepare("SELECT balance_mismatch FROM ledger_transactions WHERE currency = 'USD'").pluck().all()).toEqual([flag]);
  });

  it.each([['9000.00', 1], ['9650.00', 0]])('checks a balance of %s by the own amounts of corrected payments', async (balance, flag) => {
    hold(...history);
    await refresh();
    db.prepare(`UPDATE ledger_transactions
      SET corrected_amount = 300, corrected_currency = 'USD', corrected_value_date = date`).run();
    hold(...history, usd(balance));
    await refresh();
    expect(db.prepare("SELECT balance_mismatch FROM ledger_transactions WHERE corrected_amount IS NULL").pluck().all()).toEqual([flag]);
  });

  it('does not check a message older than another of its account', async () => {
    hold(...history);
    await refresh();
    hold(...history, usd('9000.00', MINUTE - 70_000));
    await refresh();
    expect(flags()).toEqual([0]);
  });

  it('does not compare two sources that carry the same identifier', async () => {
    addSource('c-2');
    templates.upsert('c-2', FULL);
    hold(...history);
    stored.set('c-2', [usd('9000.00')]);
    await refresh();
    expect(flags()).toEqual([0]);
  });

  it('does not check without an account identifier', async () => {
    hold(...history, message('u1', 'PAY 10 USD bal 9000.00', MINUTE));
    await refresh();
    expect(flags()).toEqual([0]);
  });

  it('does not flag an account whose balance is in another currency', async () => {
    const own = (id: string, balance: string, at: number): SourceMessage => message(id, `PAY 10 USD on x12 bal ${balance}`, at);
    hold(own('a', '1010.00', MINUTE - 60_000), own('b', '1000.00', MINUTE - 50_000), own('c', '990.00', MINUTE));
    await refresh();
    expect(checked().map((row) => [row.base_amount, row.balance_mismatch])).toEqual([[33835, 0], [33835, 0], [33835, 0]]);
  });

  const copy = (id: string, at = MINUTE + 12_000): SourceMessage => usd('9650.00', at, id);

  it('does not check a possible duplicate', async () => {
    hold(...history, copy('export-1', MINUTE));
    await refresh();
    hold(...history, copy('f1'), copy('f2'));
    await refresh();
    expect(flags()).toEqual([0, 0, 0]);
  });

  it('does not check a possible duplicate that failed to read at first', async () => {
    hold(...history, copy('export-1', MINUTE));
    await refresh();
    const exec = regex.exec.bind(regex);
    let failures = 1;
    regex.exec = (pattern, flagsOf, subject) => subject.includes('USD') && failures-- > 0
      ? Promise.reject(new RegexExecutionError('timeout', 'test', pattern, 'x'))
      : exec(pattern, flagsOf, subject);
    hold(...history, copy('f1'), copy('f2'));
    await refresh();
    expect(flags()).toEqual([0, 0]);
    await refresh();
    expect(flags()).toEqual([0, 0, 0]);
  });

  it('makes no check when the rate comes later', async () => {
    quotes.clear();
    hold(...history, usd('9000.00'));
    await refresh();
    quotes.set('2026-06-01 USD', 33.835);
    now += 30 * 60_000;
    await refresh();
    expect(checked()).toEqual([{ currency: 'USD', base_amount: 33835, balance_mismatch: 0 }]);
  });

  it('keeps the flag when the message changes', async () => {
    hold(...history, usd('9000.00'));
    await refresh();
    hold(...history, message('u1', 'PAY 11 USD on x12 bal 9000.00', MINUTE));
    await refresh();
    expect(checked()).toEqual([{ currency: 'USD', base_amount: 37219, balance_mismatch: 1 }]);
  });

  it('compares with the new balance of a changed neighbour', async () => {
    const older = thb('h0', '10200.00', MINUTE - 70_000);
    hold(older, ...history);
    await refresh();
    hold(older, history[0], thb('h2', '9338.35', MINUTE - 50_000));
    await refresh();
    expect(changes()).toEqual([]);
    hold(older, history[0], thb('h2', '9338.35', MINUTE - 50_000), usd('9000.00'));
    await refresh();
    expect(flags()).toEqual([0]);
  });
});

describe('refresh: changed templates', () => {
  const CREDIT = { ...TEMPLATE, amount_sign: 'credit' as const };
  const kinds = (): string[] => changes().map((row) => row.kind);
  const revision = (): string | null =>
    db.prepare(`SELECT template_revision FROM ledger_sources WHERE source_id = 'c-1'`).pluck().get() as string | null;

  it('reads every recorded message again, also one that is gone, and only once', async () => {
    hold(message('m1', 'PAY 1 THB', 100), message('m2', 'GET 2 THB', 200), message('m3', 'PAY 3 THB', 300));
    await refresh();
    const before = facts();
    now += 5000;
    templates.upsert('c-1', { ...TEMPLATE, pattern: 'PAY \\d(?<original_amount>\\d*) (?<original_currency>\\S+)' });
    templates.upsert('c-1', { ...TEMPLATE, name: 'both', pattern: '(?:PAY|GET) (?<original_amount>\\S+) (?<original_currency>\\S+)', amount_sign: 'credit' });
    hold(message('m2', 'GET 2 THB', 200), message('m3', 'PAY 3 THB', 300));
    await refresh();

    expect(transactions()).toEqual([
      expect.objectContaining({ id: before[0].id, seq: 1, amount: 100, direction: 'in', first_seen_at: START }),
      expect.objectContaining({ id: before[1].id, seq: 2, amount: 300, direction: 'in', first_seen_at: START }),
      expect.objectContaining({ seq: 3, amount: 200, direction: 'in', first_seen_at: now }),
    ]);
    const log = changes();
    expect(log.map((row) => [row.transaction_id, row.kind, row.at])).toEqual([
      [before[0].id, 'revised', now], [before[1].id, 'revised', now],
    ]);
    expect(JSON.parse(log[0].old_values!)).toMatchObject({ amount: 100, direction: 'out' });
    expect(JSON.parse(log[0].new_values!)).toMatchObject({ amount: 100, direction: 'in' });

    regex.calls.length = 0;
    await refresh();
    expect(regex.calls).toEqual([]);
  });

  it('gives an open transaction the amount that the edited template reads', async () => {
    const pattern = 'PAY (?<original_amount>\\S+) of (?<total>\\S+) (?<original_currency>\\S+)';
    templates.upsert('c-1', { ...TEMPLATE, pattern });
    hold(message('m1', 'PAY 1 of 2.50 THB'));
    await refresh();
    const [before] = facts();
    templates.upsert('c-1', { ...TEMPLATE, pattern: 'PAY \\S+ of (?<original_amount>\\S+) (?<original_currency>\\S+)' });
    await refresh();
    expect(facts()).toEqual([{ ...before, amount: 250 }]);
    const [entry] = changes();
    expect(entry.kind).toBe('revised');
    expect([entry.old_values, entry.new_values].map((values) => (JSON.parse(values!) as { amount: number }).amount)).toEqual([100, 250]);
  });

  it('keeps the facts of a deactivated template and logs that once', async () => {
    hold(message('m1', 'PAY 1 THB'));
    await refresh();
    const before = facts();
    templates.setActive('c-1', 'pay', false);
    await refresh();
    templates.upsertAlias('c-1', 'x', 'THB');
    await refresh();
    hold(message('m1', 'PAY 9 THB'));
    await refresh();
    expect(facts()).toEqual(before);
    expect(kinds()).toEqual(['unreadable']);

    templates.setActive('c-1', 'pay', true);
    await refresh();
    expect(facts()).toEqual([{ ...before[0], amount: 900 }]);
    templates.setActive('c-1', 'pay', false);
    await refresh();
    expect(kinds()).toEqual(['unreadable', 'revised', 'unreadable']);
  });

  it('follows an alias', async () => {
    hold(message('m1', 'PAY 1 baht'));
    await refresh();
    templates.upsertAlias('c-1', 'baht', 'THB');
    await refresh();
    expect(transactions()).toEqual([expect.objectContaining({ currency: 'THB', base_amount: 100 })]);
    expect(kinds()).toEqual(['revised']);
  });

  it('reads the date of a message in the timezone of its template', async () => {
    const pattern = `${TEMPLATE.pattern} on (?<date>.+)`;
    templates.upsert('c-1', { ...TEMPLATE, pattern });
    hold(message('m1', 'PAY 1 THB on 31 May 2026 23:30'));
    await refresh();
    expect(facts()[0].occurred_at).toBe(Date.parse('2026-05-31T16:30:00Z'));
    templates.upsert('c-1', { ...TEMPLATE, pattern, timezone: 'America/New_York' });
    await refresh();
    expect(transactions()).toEqual([
      expect.objectContaining({ date: '2026-05-31', occurred_at: Date.parse('2026-06-01T03:30:00Z') }),
    ]);
  });

  it('applies a write to every owner of the chat, each in their own refresh', async () => {
    addSource('c-1', 'u-other');
    hold(message('m1', 'PAY 1 THB'));
    await refresh();
    await refresh('u-other');
    templates.upsert('c-1', CREDIT);
    await refresh();
    expect(transactions().map((row) => [row.owner, row.direction])).toEqual([['u-other', 'out'], [OWNER, 'in']]);
    await refresh('u-other');
    expect(transactions().map((row) => row.direction)).toEqual(['in', 'in']);
  });

  it('never changes a checked transaction', async () => {
    hold(message('m1', 'PAY 1 THB'));
    await refresh();
    db.exec(`UPDATE ledger_transactions SET state = 'checked'`);
    const before = transactions();
    templates.upsert('c-1', CREDIT);
    await refresh();
    expect(transactions()).toEqual(before);
    expect(kinds()).toEqual(['correction_proposed']);
  });

  it('goes on where five failures in a row stopped it, after new messages', async () => {
    const texts = Array.from({ length: 7 }, (_, index) => `PAY ${index + 1} THB`);
    hold(...texts.map((text, index) => message(`m${index + 1}`, text, 100 + index)));
    await refresh();
    for (const text of texts.slice(0, 5)) regex.failing.set(text, 'timeout');
    templates.upsert('c-1', CREDIT);
    stored.get('c-1')!.push(message('m8', 'PAY 8 THB', 900));
    regex.calls.length = 0;
    await refresh();
    expect(regex.calls).toEqual(['PAY 8 THB', ...texts.slice(0, 5)]);
    expect(transactions().map((row) => row.direction)).toEqual([...Array<string>(7).fill('out'), 'in']);

    regex.failing.clear();
    regex.calls.length = 0;
    await refresh();
    expect(regex.calls).toEqual([...texts.slice(5), ...texts.slice(0, 5)]);
    expect(transactions().every((row) => row.direction === 'in')).toBe(true);
    regex.calls.length = 0;
    await refresh();
    expect(regex.calls).toEqual([]);
  });

  it('reads a changed message once, and its new text', async () => {
    hold(message('m1', 'PAY 1 THB'));
    await refresh();
    templates.upsert('c-1', CREDIT);
    hold(message('m1', 'PAY 2 THB'));
    regex.calls.length = 0;
    await refresh();
    expect(regex.calls).toEqual(['PAY 2 THB']);
  });

  it('leaves the revision and every message as they were when the write fails', async () => {
    hold(message('m1', 'PAY 1 THB', 100), message('m2', 'PAY 2 THB', 200));
    await refresh();
    const before = [transactions(), messages(), revision()];
    templates.upsert('c-1', CREDIT);
    db.exec(`
      CREATE TRIGGER fail BEFORE INSERT ON ledger_changes WHEN (SELECT COUNT(*) FROM ledger_changes) = 3
      BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    await expect(refresh()).rejects.toThrow('disk full');
    expect([transactions(), messages(), revision()]).toEqual(before);
    db.exec('DROP TRIGGER fail');
    await refresh();
    expect(transactions().map((row) => row.direction)).toEqual(['in', 'in']);
    expect(revision()).not.toBe(before[2]);
  });

  it('skips a source whose template has an unknown timezone, and reads it once that is repaired', async () => {
    addSource('c-2');
    templates.upsert('c-2', TEMPLATE);
    hold(message('m1', 'PAY 1 THB'));
    stored.set('c-2', [message('m2', 'PAY 2 THB')]);
    templates.upsert('c-1', { ...TEMPLATE, timezone: 'Mars/Base' });
    await refresh();
    expect(messages().map((row) => row.message_id)).toEqual(['m2']);
    expect(revision()).toBeNull();
    expect(logged).toEqual(['ledger source 1: templates could not be loaded']);
    templates.upsert('c-1', TEMPLATE);
    await refresh();
    expect(messages().map((row) => row.message_id)).toEqual(['m2', 'm1']);
  });

  it('reads a ledger from before template revisions again once', async () => {
    hold(message('m1', 'PAY 1 THB', 100), message('m2', 'hello', 200));
    await refresh();
    const before = transactions();
    db.exec('UPDATE ledger_sources SET template_revision = NULL');
    regex.calls.length = 0;
    await refresh();
    await refresh();
    expect(regex.calls).toEqual(['PAY 1 THB', 'hello']);
    expect(transactions()).toEqual(before);
    expect(changes()).toEqual([]);
  });

  it('uses the timezone the source has now', async () => {
    const pattern = `${TEMPLATE.pattern} on (?<date>.+)`;
    templates.upsert('c-1', { ...TEMPLATE, pattern });
    hold(message('m1', 'PAY 1 THB on 31 May 2026 23:30'));
    await refresh();
    store.updateSource(OWNER, 'line', 'c-1', { timezone: 'America/New_York' }, {});
    templates.upsert('c-1', { ...CREDIT, pattern });
    await refresh();
    expect(facts()[0].occurred_at).toBe(Date.parse('2026-06-01T03:30:00Z'));
  });

  it('makes every message due again when the templates change before the rest was read', async () => {
    const texts = Array.from({ length: 6 }, (_, index) => `PAY ${index + 1} THB`);
    hold(...texts.map((text, index) => message(`m${index + 1}`, text, 100 + index)));
    await refresh();
    for (const text of texts.slice(0, 5)) regex.failing.set(text, 'timeout');
    templates.upsert('c-1', CREDIT);
    await refresh();
    regex.failing.clear();
    templates.upsertAlias('c-1', 'x', 'THB');
    regex.calls.length = 0;
    await refresh();
    expect(regex.calls).toEqual(texts);
    expect(transactions().every((row) => row.direction === 'in')).toBe(true);
  });

  it('reads more than five failed messages in one refresh after the template is repaired', async () => {
    const texts = Array.from({ length: 7 }, (_, index) => `PAY ${index + 1} THB`);
    for (const text of texts) regex.failing.set(text, 'timeout');
    hold(...texts.map((text, index) => message(`m${index + 1}`, text, 100 + index)));
    await refresh();
    await refresh();
    expect(failedIds()).toHaveLength(7);
    regex.failing.clear();
    templates.upsert('c-1', CREDIT);
    regex.calls.length = 0;
    await refresh();
    expect(regex.calls).toEqual(texts);
    expect(transactions()).toHaveLength(7);
    expect(failedIds()).toEqual([]);
  });

  it('keeps the id of an imported message whose fetched copy arrives with the template change', async () => {
    hold(message('export-a', 'PAY 1 THB', 60_000));
    await refresh();
    const [before] = transactions();
    templates.upsert('c-1', CREDIT);
    hold(message('f1', 'PAY 1 THB', 72_000));
    regex.calls.length = 0;
    await refresh();
    expect(regex.calls).toEqual(['PAY 1 THB']);
    expect(transactions()).toEqual([expect.objectContaining({ id: before.id, direction: 'in' })]);
  });

  it('logs nothing for a converted transaction that reads the same', async () => {
    quotes.set('2026-06-01 USD', 33.835);
    hold(message('m1', 'PAY 10 USD'));
    await refresh();
    const before = transactions();
    expect(before).toEqual([expect.objectContaining({ base_amount: 33835 })]);
    templates.upsertAlias('c-1', 'x', 'THB');
    await refresh();
    expect(transactions()).toEqual(before);
    expect(changes()).toEqual([]);
    expect(asked).toHaveLength(1);
  });
});

describe('refresh: the answers of the owner', () => {
  it('keeps category, mark and state through a changed message, a changed template and a restart', async () => {
    store.addCategory(OWNER, 'Food', {});
    stored.set('c-1', [message('m1', 'PAY 1 THB'), message('m2', 'PAY 2 THB'), message('m3', 'PAY 3 THB')]);
    await refresh();
    const [first, second, open] = transactions().map(({ id }) => id);
    store.classify(OWNER, { answers: [{ transaction_id: first, category: 'Food' }, { transaction_id: second, refunded: true }] }, {});
    store.classify(OWNER, { answers: [{ transaction_id: first, category: 'internal transfer' }] }, {});
    const checked = (): unknown[] => transactions().filter(({ id }) => id !== open);
    const trace = (): unknown[] => db.prepare(
      'SELECT transaction_id, set_by, state, category, refunded FROM ledger_classification_trace ORDER BY id',
    ).all();
    const before = checked();
    expect(before).toMatchObject([{ state: 'checked', refunded: 0 }, { state: 'checked', category_id: null, refunded: 1 }]);
    const entries = [[first, 'Food', 0], [second, null, 1], [first, 'internal transfer', 0]]
      .map(([id, category, refunded]) => ({ transaction_id: id, set_by: 'owner', state: 'checked', category, refunded }));
    const ingested = [first, second, open]
      .map((id) => ({ transaction_id: id, set_by: 'auto', state: 'unidentified', category: null, refunded: 0 }));
    expect(trace()).toEqual([...ingested, ...entries]);

    stored.set('c-1', [message('m1', 'PAY 10 THB'), message('m2', 'PAY 20 THB'), message('m3', 'PAY 30 THB')]);
    await refresh();
    templates.upsert('c-1', { ...TEMPLATE, amount_sign: 'credit' });
    await refresh();
    store.close();
    store = new LedgerStore(dbPath, { steps: FINISHED_SCHEMA, now: () => now });
    refresher = makeRefresher();
    await refresh();

    expect(checked()).toEqual(before);
    expect(trace()).toEqual([...ingested, ...entries]);
    expect(store.classificationRevision(OWNER)).toBe(3);
    // The open one followed both changes.
    expect(transactions().find(({ id }) => id === open)).toMatchObject({ state: 'unidentified', amount: 3000, direction: 'in' });
  });
});

describe('refresh: merchants', () => {
  const classified = (): unknown[] => db.prepare(`
    SELECT t.merchant_code AS code, t.state, m.name AS merchant, c.name AS category
    FROM ledger_transactions t LEFT JOIN ledger_merchants m ON m.id = t.merchant_id LEFT JOIN ledger_categories c ON c.id = t.category_id
    ORDER BY t.seq
  `).all();
  const trace = (): unknown[] =>
    db.prepare('SELECT set_by, state, merchant, category FROM ledger_classification_trace ORDER BY id').all();
  const row = (code: string | null, state: string, merchant: string | null = null, category: string | null = null): unknown =>
    ({ code, state, merchant, category });
  const entry = (state: string, merchant: string | null = null, category: string | null = null): unknown =>
    ({ set_by: 'auto', state, merchant, category });

  beforeEach(() => {
    for (const name of ['Food', 'Taxi']) store.addCategory(OWNER, name, {});
    store.addMerchant(OWNER, { name: 'Cafe', patterns: ['cafe*'], categories: ['Food'] }, {});
    store.addMerchant(OWNER, { name: 'Grab', patterns: ['grab*'], categories: ['Taxi', 'Food'] }, {});
    store.addMerchant(OWNER, { name: 'Card bill', patterns: ['card payment'], categories: ['internal transfer'] }, {});
    for (const name of ['One', 'Two']) store.addMerchant(OWNER, { name, patterns: ['both'], categories: ['Food'] }, {});
  });

  it('classifies what arrives by its merchant code, with one trace entry each', async () => {
    stored.set('c-1', ['Cafe 12', 'GRAB_1234', 'Card  Payment', 'BOTH', 'Elsewhere', null]
      .map((code, index) => message(`m${index}`, `PAY ${index + 1} THB${code === null ? '' : ` at ${code}`}`, START - 1000 + index)));
    await refresh();
    const expected: Array<[string | null, string, (string | null)?, (string | null)?]> = [
      ['Cafe 12', 'auto', 'Cafe', 'Food'], ['GRAB_1234', 'suggested', 'Grab'], ['Card Payment', 'auto', 'Card bill', 'internal transfer'],
      ['BOTH', 'unidentified'], ['Elsewhere', 'unidentified'], [null, 'unidentified'],
    ];
    expect(classified()).toEqual(expected.map((values) => row(...values)));
    expect(trace()).toEqual(expected.map(([, ...values]) => entry(...values)));
    const states = db.prepare("SELECT new_values ->> 'state' FROM ledger_changes ORDER BY id").pluck().all();
    expect(states).toEqual(expected.map(([, state]) => state));

    await refresh();
    expect(trace()).toHaveLength(6);
  });

  it('follows another merchant code of a changed message and of a changed template', async () => {
    stored.set('c-1', [message('m1', 'PAY 1 THB at Cafe | GRAB_1')]);
    await refresh();
    stored.set('c-1', [message('m1', 'PAY 1 THB at Nowhere | GRAB_1')]);
    await refresh();
    expect(classified()).toEqual([row('Nowhere', 'unidentified')]);
    templates.upsert('c-1', { ...TEMPLATE, pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) at [^|]+\\| (?<merchant>\\S+)' });
    await refresh();
    expect(classified()).toEqual([row('GRAB_1', 'suggested', 'Grab')]);
    expect(trace()).toEqual([entry('auto', 'Cafe', 'Food'), entry('unidentified'), entry('suggested', 'Grab')]);
    const log = db.prepare("SELECT kind, old_values ->> 'state' AS before, new_values ->> 'state' AS after FROM ledger_changes ORDER BY id").all();
    expect(log).toEqual([
      { kind: 'new', before: null, after: 'auto' },
      { kind: 'revised', before: 'auto', after: 'unidentified' },
      { kind: 'revised', before: 'unidentified', after: 'suggested' },
    ]);
  });

  it('writes no trace entry when other facts leave the classification as it is', async () => {
    stored.set('c-1', [message('m1', 'PAY 1 THB at Cafe 1')]);
    await refresh();
    stored.set('c-1', [message('m1', 'PAY 2 THB at Cafe 2')]);
    await refresh();
    expect(transactions()).toMatchObject([{ amount: 200, state: 'auto' }]);
    expect(trace()).toEqual([entry('auto', 'Cafe', 'Food')]);
  });

  it('leaves a checked transaction alone when its merchant code changes', async () => {
    stored.set('c-1', [message('m1', 'PAY 1 THB at GRAB_1')]);
    await refresh();
    store.classify(OWNER, { answers: [{ transaction_id: transactions()[0].id, category: 'Taxi' }] }, {});
    const before = [transactions(), trace()];
    stored.set('c-1', [message('m1', 'PAY 1 THB at Cafe')]);
    await refresh();
    expect([transactions(), trace()]).toEqual(before);
    expect(classified()).toEqual([row('GRAB_1', 'checked', 'Grab', 'Taxi')]);
  });

  it('uses only the merchants of the owner who follows the chat', async () => {
    addSource('c-1', 'u-other');
    stored.set('c-1', [message('m1', 'PAY 1 THB at Cafe')]);
    await refresh();
    await refresh('u-other');
    expect(transactions().map(({ owner, state }) => [owner, state])).toEqual([['u-other', 'unidentified'], [OWNER, 'auto']]);
  });
});

describe('refresh: reversals', () => {
  const VOID = { ...TEMPLATE, name: 'void', pattern: TEMPLATE.pattern.replace('PAY', 'VOID'), amount_sign: 'credit' as const };
  const HINTED = { ...VOID, reversal: true };
  const marks = (): unknown[] => db.prepare(
    'SELECT merchant_code AS code, state, reversal FROM ledger_transactions ORDER BY seq',
  ).all();
  const trace = (): unknown[] => db.prepare('SELECT set_by, state, category, reversal FROM ledger_classification_trace ORDER BY id').all();
  const logged = (): unknown[] => db.prepare(`
    SELECT kind, old_values ->> 'reversal' AS before, new_values ->> 'reversal' AS after FROM ledger_changes ORDER BY id
  `).all();
  const counted = (): boolean[] => store.listTransactions(OWNER, {
    resolved: store.resolveFilter(OWNER, {}), order: 'ingest', limit: 50, text: false, changes: false,
  }).rows.map((row) => row.counts_in_totals);

  beforeEach(() => {
    store.addCategory(OWNER, 'Food', {});
    store.addMerchant(OWNER, { name: 'Cafe', patterns: ['cafe'], categories: ['Food'] }, {});
  });

  it('marks what a template with the hint reads, whatever its merchant', async () => {
    templates.upsert('c-1', HINTED);
    hold(message('m1', 'PAY 1 THB at Cafe', 1), message('m2', 'VOID 1 THB at Cafe', 2), message('m3', 'VOID 2 THB', 3));
    await refresh();
    expect(marks()).toEqual([
      { code: 'Cafe', state: 'auto', reversal: 0 }, { code: 'Cafe', state: 'auto', reversal: 1 }, { code: null, state: 'unidentified', reversal: 1 },
    ]);
    expect(counted()).toEqual([true, false, false]);
    expect(trace()).toEqual([
      { set_by: 'auto', state: 'auto', category: 'Food', reversal: 0 },
      { set_by: 'auto', state: 'auto', category: 'Food', reversal: 1 },
      { set_by: 'auto', state: 'unidentified', category: null, reversal: 1 },
    ]);
    expect(logged()).toEqual([0, 1, 1].map((after) => ({ kind: 'new', before: null, after })));
  });

  it('follows the hint of the template on open transactions, with one log and one trace entry each time', async () => {
    templates.upsert('c-1', VOID);
    hold(message('m1', 'VOID 1 THB at Cafe'));
    await refresh();
    const [before] = transactions();
    expect(counted()).toEqual([true]);

    templates.upsert('c-1', HINTED);
    await refresh();
    await refresh();
    expect(transactions()).toEqual([{ ...before, reversal: 1, revision: 2 }]);
    expect(counted()).toEqual([false]);

    templates.upsert('c-1', VOID);
    await refresh();
    expect(transactions()).toEqual([{ ...before, revision: 3 }]);
    expect(counted()).toEqual([true]);
    expect(logged()).toEqual([
      { kind: 'new', before: null, after: 0 }, { kind: 'revised', before: 0, after: 1 }, { kind: 'revised', before: 1, after: 0 },
    ]);
    expect(trace()).toEqual([0, 1, 0].map((reversal) => ({ set_by: 'auto', state: 'auto', category: 'Food', reversal })));
  });

  it('writes one trace entry when the mark and the merchant change together', async () => {
    hold(message('m1', 'PAY 1 THB at Cafe'));
    templates.upsert('c-1', HINTED);
    await refresh();
    hold(message('m1', 'VOID 1 THB at Elsewhere'));
    await refresh();
    expect(marks()).toEqual([{ code: 'Elsewhere', state: 'unidentified', reversal: 1 }]);
    expect(trace()).toHaveLength(2);
  });

  it('leaves a checked transaction as it is when the hint is added or removed', async () => {
    templates.upsert('c-1', VOID);
    hold(message('m1', 'VOID 1 THB at Cafe', 1));
    await refresh();
    const [{ id: first }] = transactions();
    store.classify(OWNER, { answers: [{ transaction_id: first, category: 'Food' }] }, {});
    templates.upsert('c-1', HINTED);
    hold(message('m1', 'VOID 1 THB at Cafe', 1), message('m2', 'VOID 2 THB', 2));
    await refresh();
    const second = transactions()[1].id;
    store.classify(OWNER, { answers: [{ transaction_id: second, refunded: true }] }, {});
    const before = [transactions(), trace(), logged()];
    expect(marks()).toEqual([{ code: 'Cafe', state: 'checked', reversal: 0 }, { code: null, state: 'checked', reversal: 1 }]);

    for (const template of [VOID, HINTED]) {
      templates.upsert('c-1', template);
      await refresh();
      expect([transactions(), trace(), logged()]).toEqual(before);
    }
  });

  it('keeps the mark through a merchant write and when no template reads the message any more', async () => {
    templates.upsert('c-1', HINTED);
    hold(message('m1', 'VOID 1 THB at Cafe'));
    await refresh();
    store.deleteMerchant(OWNER, 'Cafe', {});
    templates.setActive('c-1', 'void', false);
    await refresh();
    expect(marks()).toEqual([{ code: 'Cafe', state: 'unidentified', reversal: 1 }]);
    expect(trace()).toEqual([
      { set_by: 'auto', state: 'auto', category: 'Food', reversal: 1 }, { set_by: 'auto', state: 'unidentified', category: null, reversal: 1 },
    ]);
  });

  it('keeps the mark in the log entry of a late rate', async () => {
    templates.upsert('c-1', HINTED);
    hold(message('m1', 'VOID 10 USD'));
    await refresh();
    quotes.set('2026-06-01 USD', 33);
    now += 3_600_000;
    await refresh();
    expect(logged()).toEqual([{ kind: 'new', before: null, after: 1 }, { kind: 'valued', before: 1, after: 1 }]);
  });
});

describe('refresh: proposed corrections', () => {
  interface Proposal { id: string; proposed_at: number; amount: number; decision: string; decided_at: number | null }
  const proposals = (): Proposal[] =>
    db.prepare('SELECT id, proposed_at, amount, decision, decided_at FROM ledger_corrections ORDER BY seq').all() as Proposal[];
  const decisions = (): unknown[] => proposals().map(({ amount, decision }) => [amount, decision]);
  const kinds = (): string[] => changes().map((entry) => entry.kind);
  /** Refreshes with another text of the one message, a second later. */
  const change = async (text: string): Promise<void> => {
    now += 1000;
    hold(message('m1', text));
    await refresh();
  };
  /** What the owner decides about the last proposal. */
  const decide = (decision: 'accept' | 'reject'): void => {
    store.classify(OWNER, { corrections: [{ correction_id: proposals().slice(-1)[0].id, decision }] }, {});
  };

  beforeEach(async () => {
    store.addCategory(OWNER, 'Food', {});
    hold(message('m1', 'PAY 1 THB'));
    await refresh();
    store.classify(OWNER, { answers: [{ transaction_id: transactions()[0].id, category: 'Food' }] }, {});
  });

  it('proposes other facts once, with a log entry of both sets, and touches nothing else', async () => {
    const before = transactions();
    await change('PAY 2 THB at SHOP');
    const [{ id, ...proposal }] = proposals();
    expect(proposal).toEqual({ proposed_at: now, amount: 200, decision: 'pending', decided_at: null });
    await refresh();
    await change('Dear customer: PAY 2 THB at SHOP');
    expect(proposals()).toEqual([{ id, ...proposal }]);
    expect(transactions()).toEqual(before);
    const [entry, ...others] = changes();
    expect(others).toEqual([]);
    expect(entry).toMatchObject({ transaction_id: before[0].id, kind: 'correction_proposed', at: proposal.proposed_at });
    expect(JSON.parse(entry.old_values!)).toMatchObject({ amount: 100, merchant_code: null, state: 'checked', base_amount: 100 });
    expect(JSON.parse(entry.new_values!)).toMatchObject({ amount: 200, merchant_code: 'SHOP', state: 'checked', base_amount: 200 });
  });

  it('proposes them for a marked duplicate too, whose mark stays through a read and a decision', async () => {
    hold(message('m1', 'PAY 1 THB'), message('m2', 'PAY 5 THB'));
    await refresh();
    const [first, second] = transactions().map(({ id }) => id);
    store.classify(OWNER, { duplicates: [{ transaction_id: first, duplicate_of: second }] }, {});
    const needing = (): number => store.transactionCounts(OWNER, { provider: 'line', source_id: 'c-1' }).needs_review;
    const before = needing();
    hold(message('m1', 'PAY 2 THB'), message('m2', 'PAY 5 THB'));
    await refresh();
    expect(decisions()).toEqual([[200, 'pending']]);
    expect(needing()).toBe(before + 1);
    expect(transactions()[0]).toMatchObject({ amount: 100, state: 'checked', duplicate_of: second });
    decide('accept');
    // What the message of the marked row says has changed with the accepted correction.
    expect(needing()).toBe(before + 1);
    expect(transactions()[0]).toMatchObject({ amount: 200, state: 'checked', duplicate_of: second });
  });

  it('replaces it under a new id when a later read gives other facts', async () => {
    await change('PAY 2 THB');
    await change('PAY 3 THB');
    const [first, second] = proposals();
    expect(first).toMatchObject({ amount: 200, decision: 'replaced', decided_at: now });
    expect(second).toMatchObject({ amount: 300, decision: 'pending', proposed_at: now, decided_at: null });
    expect(second.id).not.toBe(first.id);
    expect(kinds()).toEqual(['correction_proposed', 'correction_proposed']);
  });

  it('withdraws it when a later read gives the stored facts, and proposes the same facts anew after that', async () => {
    await change('PAY 2 THB');
    await change('PAY 1.00 THB');
    expect(proposals()).toMatchObject([{ decision: 'withdrawn', decided_at: now }]);
    expect(kinds()).toEqual(['correction_proposed']);
    await change('PAY 2 THB');
    expect(decisions()).toEqual([[200, 'withdrawn'], [200, 'pending']]);
  });

  it('withdraws it when no template reads the message any more, after a new text or a template write', async () => {
    await change('PAY 2 THB');
    await change('gone wrong');
    expect(decisions()).toEqual([[200, 'withdrawn']]);
    await change('PAY 2 THB');
    templates.setActive('c-1', 'pay', false);
    await refresh();
    expect(decisions()).toEqual([[200, 'withdrawn'], [200, 'withdrawn']]);
    expect(kinds()).toEqual(['correction_proposed', 'unreadable', 'correction_proposed', 'unreadable']);
  });

  it('keeps it while the template fails to run, and follows the read that succeeds later', async () => {
    await change('PAY 2 THB');
    const before = proposals();
    regex.failing.set('PAY 3 THB', 'timeout');
    await change('PAY 3 THB');
    expect(proposals()).toEqual(before);
    regex.failing.clear();
    await refresh();
    expect(decisions()).toEqual([[200, 'replaced'], [300, 'pending']]);
  });

  it('does not propose rejected facts again, and withdraws another proposal for them', async () => {
    await change('PAY 2 THB');
    decide('reject');
    await change('Again: PAY 2 THB');
    expect(decisions()).toEqual([[200, 'rejected']]);
    await change('PAY 3 THB');
    expect(decisions()).toEqual([[200, 'rejected'], [300, 'pending']]);
    await change('PAY 2 THB');
    expect(decisions()).toEqual([[200, 'rejected'], [300, 'withdrawn']]);
  });

  it('does not propose rejected facts again when a template change reads the message anew', async () => {
    await change('PAY 2 THB');
    decide('reject');
    templates.upsert('c-1', { ...TEMPLATE, type: 'transfer' });
    await refresh();
    expect(decisions()).toEqual([[200, 'rejected']]);
    templates.upsert('c-1', { ...TEMPLATE, amount_sign: TEMPLATE.amount_sign === 'debit' ? 'credit' : 'debit' });
    await refresh();
    expect(decisions()).toEqual([[200, 'rejected'], [200, 'pending']]);
    expect(kinds()).toEqual(['correction_proposed', 'correction_rejected', 'correction_proposed']);
  });

  it('forgets every rejection once another correction is accepted', async () => {
    await change('PAY 2 THB');
    decide('reject');
    await change('PAY 3 THB');
    decide('accept');
    await change('PAY 2 THB');
    expect(decisions()).toEqual([[200, 'rejected'], [300, 'accepted'], [200, 'pending']]);
  });

  it('proposes no reversal mark alone, and no stated account amount of a transaction in the base currency', async () => {
    const captured = 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+)(?: =(?<amount>\\S+) (?<currency>\\S+))?';
    templates.upsert('c-1', { ...TEMPLATE, pattern: captured, reversal: true });
    await refresh();
    await change('PAY 1 THB =5 THB');
    expect(proposals()).toEqual([]);
    expect(kinds()).toEqual([]);
    // Nor is the mark part of the values logged for another amount.
    await change('PAY 2 THB =5 THB');
    const [entry] = changes();
    for (const values of [entry.old_values, entry.new_values]) expect(JSON.parse(values!)).toMatchObject({ state: 'checked', reversal: false });
  });

  it('proposes nothing when only the missing rate of a transaction arrived', async () => {
    hold(message('m1', 'PAY 1 THB'), message('m2', 'PAY 10 USD'));
    await refresh();
    const [, { id }] = transactions();
    store.classify(OWNER, { answers: [{ transaction_id: id, category: 'Food' }] }, {});
    quotes.set('2026-06-01 USD', 33);
    now += 30 * 60_000;
    hold(message('m1', 'PAY 1 THB'), message('m2', 'PAY 10.00 USD'));
    await refresh();
    expect(kinds()).toEqual(['valued']);
    expect(proposals()).toEqual([]);
  });

  it('leaves the proposal as it was when the write fails', async () => {
    await change('PAY 2 THB');
    const before = proposals();
    db.exec(`CREATE TRIGGER fail BEFORE INSERT ON ledger_changes BEGIN SELECT RAISE(ABORT, 'injected'); END`);
    await expect(change('PAY 3 THB')).rejects.toThrow('injected');
    expect(proposals()).toEqual(before);
  });
});

describe('requestRange: marks', () => {
  it('values what it adds at the rate of its date', async () => {
    const old = START - 200 * 86_400_000;
    const day = new Date(old).toISOString().slice(0, 10);
    quotes.set(`${day} USD`, 33.835);
    stored.set('c-1', [message('m1', 'PAY 10 USD', old)]);
    const [source] = store.listSources(OWNER).sources;
    expect(await refresher.requestRange(OWNER, source, { sinceMs: old, untilMs: old })).toMatchObject({ transactionsAdded: 1 });
    expect(transactions()).toMatchObject([{ date: day, base_amount: 33835, fx_rate: 33.835 }]);
  });

  it('marks a found message that the ledger records only later', async () => {
    const old = START - 200 * 86_400_000;
    stored.set('c-1', [message('m1', 'PAY 1.00 THB', old)]);
    const file = join(dir, 'templates', 'c-1.json');
    const saved = readFileSync(file);
    writeFileSync(file, '{');
    const [source] = store.listSources(OWNER).sources;
    expect(await refresher.requestRange(OWNER, source, { sinceMs: old, untilMs: old })).toMatchObject({ messagesFound: 1, transactionsAdded: 0 });
    expect(messages()).toEqual([]);
    writeFileSync(file, saved);
    await refresh();
    expect(store.transactionCounts(OWNER, source)).toEqual({ open: 1, needs_review: 1, proposed_corrections: 0 });
  });

  it.each([false, true])('leaves an imported transaction that LINE now serves as it was, templates broken meanwhile: %s', async (broken) => {
    const old = START - 200 * 86_400_000;
    stored.set('c-1', [message('export-1', 'PAY 1.00 THB', old)]);
    await refresh();
    const before = transactions();
    stored.set('c-1', [message('m1', 'PAY 1.00 THB', old)]);
    const file = join(dir, 'templates', 'c-1.json');
    const saved = readFileSync(file);
    if (broken) writeFileSync(file, '{');
    const [source] = store.listSources(OWNER).sources;
    expect(await refresher.requestRange(OWNER, source, { sinceMs: old, untilMs: old })).toMatchObject({ messagesFound: 1, transactionsAdded: 0 });
    writeFileSync(file, saved);
    // The second time the message is known as found already.
    expect(await refresher.requestRange(OWNER, source, { sinceMs: old, untilMs: old })).toMatchObject({ messagesFound: 1, transactionsAdded: 0 });
    expect(messages()).toMatchObject([{ message_id: 'm1', transaction_id: before[0].id }]);
    expect(transactions()).toEqual(before);
    expect(store.transactionCounts(OWNER, source)).toEqual({ open: 1, needs_review: 0, proposed_corrections: 0 });
  });
});

describe('requestRange: a template change', () => {
  it('counts and marks only what it found, and leaves nothing to read again', async () => {
    const old = START - 200 * 86_400_000;
    const older = old - 86_400_000;
    stored.set('c-1', [message('m1', 'GOT 1 THB', older), message('m2', 'GOT 2 THB', old)]);
    await refresh();
    expect(transactions()).toEqual([]);
    templates.upsert('c-1', { ...TEMPLATE, pattern: 'GOT (?<original_amount>\\S+) (?<original_currency>\\S+)' });
    // Only the second one is served again; the first is read from the ledger's own copy.
    stored.set('c-1', [message('m2', 'GOT 2 THB', old)]);
    const [source] = store.listSources(OWNER).sources;
    expect(await refresher.requestRange(OWNER, source, { sinceMs: old, untilMs: old })).toMatchObject({ transactionsAdded: 1 });
    expect(transactions()).toHaveLength(2);
    expect(store.transactionCounts(OWNER, source)).toEqual({ open: 2, needs_review: 1, proposed_corrections: 0 });
    regex.calls.length = 0;
    await refresh();
    expect(regex.calls).toEqual([]);
  });
});
