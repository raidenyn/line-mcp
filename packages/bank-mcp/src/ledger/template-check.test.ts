import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';
import { RegexExecutionError, type RegexErrorCode, type RegexExecutorPort, type RegexMatch } from '../regex-executor';
import { TemplateStore, type NamedTemplate, type TemplateSet } from '../template-store';
import { LedgerStore } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';
import { LedgerRefresher } from './refresh';
import type { SourceMessage, SourcePort } from './source-port';
import { snapshotWrite, type TemplateEffect, type TemplateWrite, type WriteSnapshot } from './template-check';

const OWNER = 'u-owner';
const CHAT = 'c-1';
const START = Date.parse('2026-06-01T03:00:00Z');

const named = (name: string, pattern: string, extra: Partial<NamedTemplate> = {}): NamedTemplate =>
  ({ name, pattern, type: 'purchase', amount_sign: 'debit', ...extra });
const PAY = named('pay', 'PAY (?<original_amount>\\d+) (?<original_currency>[A-Z]{3})');
const ANY = named('any', '\\S+ (?<original_amount>\\d+) (?<original_currency>[A-Z]{3})');
const GET = named('get', 'GET (?<original_amount>\\d+) (?<original_currency>[A-Z]{3})');

const set = (...templates: NamedTemplate[]): TemplateSet => ({ templates, currency_aliases: {} });

/** Runs patterns in process, counts runs per pattern and fails the chosen ones. */
class FakeRegex implements RegexExecutorPort {
  readonly failing = new Map<string, RegexErrorCode>();
  readonly runs = new Map<string, number>();
  failures: number | null = null;
  get total(): number { return [...this.runs.values()].reduce((a, b) => a + b, 0); }
  validate(): Promise<void> { return Promise.resolve(); }
  test(): Promise<boolean> { return Promise.resolve(false); }
  exec(pattern: string, flags: string, subject: string): Promise<RegexMatch | null> {
    this.runs.set(pattern, (this.runs.get(pattern) ?? 0) + 1);
    const code = this.failing.get(pattern);
    if (code && (this.failures === null || this.failures-- > 0)) {
      return Promise.reject(new RegexExecutionError(code, 'test', pattern, 'x'));
    }
    const match = new RegExp(pattern, flags).exec(subject);
    return Promise.resolve(match && { match: match[0], groups: match.groups });
  }
}

let dir: string;
let store: LedgerStore;
let db: Database.Database;
let templates: TemplateStore;
let regex: FakeRegex;
let stored: SourceMessage[];
let refresher: LedgerRefresher;

const port: SourcePort = {
  catchUp: () => Promise.resolve({ ok: true, messages: [], caughtUpAt: START }),
  fetchRange: () => Promise.resolve({ ok: true, messages: stored, reachedStart: true }),
  read: () => stored,
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'template-check-'));
  const path = join(dir, 'bank.db');
  store = new LedgerStore(path, { steps: FINISHED_SCHEMA, now: () => START });
  db = new Database(path);
  templates = new TemplateStore(join(dir, 'templates'));
  regex = new FakeRegex();
  stored = [];
  refresher = new LedgerRefresher({
    store, openPort: () => port, templates, regex,
    rates: () => Promise.resolve(null), log: () => {},
  });
  store.addSource(OWNER, { provider: 'line', source_id: CHAT, base_currency: 'THB', owner_timezone: 'Asia/Bangkok' }, {});
});

afterEach(async () => {
  await refresher.close();
  db.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function messages(...texts: string[]): void {
  stored = texts.map((text, i) => ({ id: `m${i + 1}`, text, createdAtMs: START - 100_000 + i, imported: false }));
}

async function ingest(before: TemplateSet): Promise<void> {
  templates.save(CHAT, before);
  await refresher.refresh(OWNER, store.listSources(OWNER).sources);
  regex.runs.clear();
}

const snapshot = (write: Partial<TemplateWrite> & Pick<TemplateWrite, 'before' | 'after'>): WriteSnapshot =>
  snapshotWrite(store, OWNER, CHAT, { action: 'upsert', written: [], ...write });

async function check(before: TemplateSet, after: TemplateSet, written: string[] = []): Promise<TemplateEffect> {
  await ingest(before);
  return refresher.templateEffect(OWNER, snapshot({ before, after, written }));
}

describe('template check: overlaps and newly read', () => {
  it('lists a pair once with its messages', async () => {
    messages('PAY 1 THB', 'PAY 2 THB', 'GET 3 THB');
    const effect = await check(set(PAY), set(PAY, ANY), ['any']);
    expect(effect.overlaps.messages).toBe(2);
    expect(effect.overlaps.pairs).toEqual([
      { template: 'any', other: 'pay', messages: 2, example: expect.objectContaining({ text: 'PAY 2 THB' }) },
    ]);
    expect(effect.newlyRead.count).toBe(1);
    expect(effect.changed).toEqual([]);
  });

  it('counts two written templates against each other', async () => {
    messages('PAY 1 THB');
    const effect = await check(set(), set(PAY, ANY), ['pay', 'any']);
    expect(effect.overlaps.pairs).toHaveLength(1);
    expect(effect.overlaps.messages).toBe(1);
  });

  it('counts a message once in the pair of two written templates, and ignores one that no template reads', async () => {
    messages('PAY 1 THB', 'nothing');
    const effect = await check(set(), set(PAY, ANY), ['pay', 'any']);
    expect(effect.overlaps.pairs).toMatchObject([{ template: 'pay', other: 'any', messages: 1 }]);
    expect(effect).toMatchObject({ notChecked: 0, newlyRead: { count: 1 }, noLongerRead: 0 });
  });

  it('lists the pair with the most messages first', async () => {
    messages('GET 1 THB', 'PAY 2 THB', 'PAY 3 THB');
    const effect = await check(set(PAY, GET), set(PAY, GET, ANY), ['any']);
    expect(effect.overlaps.pairs.map((pair) => [pair.other, pair.messages])).toEqual([['pay', 2], ['get', 1]]);
    expect(effect.overlaps.messages).toBe(3);
  });

  it('ignores a deactivated template, one outside its validity and pairs the write does not touch', async () => {
    messages('PAY 1 THB');
    const off = { ...PAY, active: false as const };
    const later = { ...ANY, valid_from: '2027-01-01T00:00:00Z' };
    expect((await check(set(off), set(off, ANY), ['any'])).overlaps.pairs).toEqual([]);
    expect((await check(set(PAY), set(PAY, later), ['any'])).overlaps.pairs).toEqual([]);
    expect((await check(set(PAY, ANY), set(PAY, ANY, GET), ['get'])).overlaps.pairs).toEqual([]);
  });

  it('shows the newest three examples per template', async () => {
    messages(...Array.from({ length: 20 }, (_, i) => `PAY ${i + 1} THB`), 'GET 21 THB', 'GET 22 THB');
    const effect = await check(set(), set(PAY, GET), ['pay', 'get']);
    expect(effect.newlyRead.count).toBe(22);
    expect(effect.newlyRead.examples.map((e) => e.message.text))
      .toEqual(['PAY 20 THB', 'PAY 19 THB', 'PAY 18 THB', 'GET 22 THB', 'GET 21 THB']);
    expect(effect.newlyRead.examples[0].values).toMatchObject({ amount: 2000, currency: 'THB', state: 'unidentified' });
  });
});

describe('template check: changed transactions', () => {
  const OF = named('pay', 'PAY (?<original_amount>\\d+) of \\d+ (?<original_currency>[A-Z]{3})');
  const SECOND = named('pay', 'PAY \\d+ of (?<original_amount>\\d+) (?<original_currency>[A-Z]{3})');

  it('lists them in ingest order with both values and writes nothing', async () => {
    messages('PAY 1 of 10 THB', 'PAY 2 of 20 THB');
    const effect = await check(set(OF), set(SECOND), ['pay']);
    expect(effect.changed.map((c) => [c.seq, c.before.amount, c.after.amount])).toEqual([[1, 100, 1000], [2, 200, 2000]]);
    expect(db.prepare('SELECT amount FROM ledger_transactions ORDER BY seq').pluck().all()).toEqual([100, 200]);
  });

  it('lists a transaction whose base amount alone changes, and not an unchanged converted one', async () => {
    const captured = named('fx', 'PAY (?<original_amount>\\d+) (?<original_currency>[A-Z]{3}) = (?<amount>\\d+) (?<currency>[A-Z]{3})');
    const plain = named('fx', 'PAY (?<original_amount>\\d+) (?<original_currency>[A-Z]{3}) = \\d+ [A-Z]{3}');
    messages('PAY 10 USD = 352 THB');
    await ingest(set(captured));
    store.publishRefresh(OWNER, [], [], [], [{ date: '2026-06-01', currency: 'USD', rate: 33.835 }]);
    const changed = await refresher.templateEffect(OWNER, snapshot({ before: set(captured), after: set(plain), written: ['fx'] }));
    expect(changed.changed.map((c) => [c.before.base_amount, c.after.base_amount])).toEqual([[35200, 33835]]);
    const same = await refresher.templateEffect(OWNER, snapshot({ before: set(captured), after: set(captured), written: ['fx'] }));
    expect(same.changed).toEqual([]);
  });

  it('counts a transaction that no template reads any more, once', async () => {
    messages('PAY 1 THB');
    expect((await check(set(PAY), set())).noLongerRead).toBe(1);
    db.prepare('UPDATE ledger_messages SET unreadable = 1').run();
    const effect = await refresher.templateEffect(OWNER, snapshot({ before: set(PAY), after: set() }));
    expect(effect.noLongerRead).toBe(0);
    expect(effect.changed).toEqual([]);
  });

  it('lists a transaction whose reversal mark alone changes, and its token covers the mark', async () => {
    const hinted = set({ ...PAY, reversal: true });
    messages('PAY 1 THB', 'PAY 2 THB');
    await ingest(set(PAY));
    db.prepare("UPDATE ledger_transactions SET state = 'checked' WHERE seq = 2").run();
    const write = { before: set(PAY), after: hinted, written: ['pay'] };
    const taken = snapshot(write);
    const { changed } = await refresher.templateEffect(OWNER, taken);
    expect(changed).toEqual([{ seq: 1, id: expect.any(String), kind: 'revised', before: expect.objectContaining({ reversal: false }), after: { ...changed[0].before, reversal: true } }]);
    db.prepare('UPDATE ledger_transactions SET reversal = 1 WHERE seq = 1').run();
    expect(snapshot(write).token).not.toBe(taken.token);
    expect((await refresher.templateEffect(OWNER, snapshot(write))).changed).toEqual([]);
  });

  it('gives other facts of a checked transaction as a proposal, unless they are pending or rejected', async () => {
    messages('PAY 1 of 10 THB');
    await ingest(set(OF));
    db.prepare("UPDATE ledger_transactions SET state = 'checked'").run();
    const effect = (after: TemplateSet): Promise<TemplateEffect> =>
      refresher.templateEffect(OWNER, snapshot({ before: set(OF), after, written: [] }));
    const { changed } = await effect(set(SECOND));
    expect(changed).toMatchObject([{ seq: 1, kind: 'correction_proposed', before: { amount: 100 }, after: { amount: 1000, state: 'checked' } }]);
    expect(await effect(set())).toMatchObject({ changed: [], noLongerRead: 0 });

    const tokens = new Set([snapshot({ before: set(OF), after: set(SECOND) }).token]);
    await ingest(set(SECOND));
    for (const decision of [null, 'rejected']) {
      if (decision) db.prepare('UPDATE ledger_corrections SET decision = ?, decided_at = 1').run(decision);
      expect((await effect(set(SECOND))).changed).toEqual([]);
      tokens.add(snapshot({ before: set(OF), after: set(SECOND) }).token);
    }
    expect(tokens.size).toBe(3);
  });
});

describe('template check: failing templates', () => {
  const eight = (): void => messages(...Array.from({ length: 8 }, (_, i) => `PAY ${i + 1} THB`));
  const BAD = named('bad', 'BAD (?<original_amount>\\d+) (?<original_currency>[A-Z]{3})');
  const WORSE = named('worse', 'WORSE (?<original_amount>\\d+) (?<original_currency>[A-Z]{3})');

  it('stops a template after five failures', async () => {
    eight();
    regex.failing.set(BAD.pattern, 'timeout');
    const effect = await check(set(), set(BAD), ['bad']);
    expect(regex.runs.get(BAD.pattern)).toBe(5);
    expect(effect.failing).toEqual([{ template: 'bad', messages: 8, stopped: true }]);
    expect(effect.notChecked).toBe(8);
  });

  it('goes on with the others when an unwritten template fails', async () => {
    eight();
    regex.failing.set(BAD.pattern, 'timeout');
    regex.failing.set(WORSE.pattern, 'timeout');
    const effect = await check(set(), set(BAD, { ...WORSE, active: false }), []);
    expect(effect.failing).toEqual([{ template: 'bad', messages: 8, stopped: true }]);
  });

  it('does not run a template with an unknown timezone', async () => {
    messages('PAY 1 THB');
    const odd = { ...GET, timezone: 'Not/AZone' };
    await ingest(set(PAY));
    const named_ = await refresher.templateEffect(OWNER, snapshot({ before: set(PAY), after: set(PAY, odd), written: [] }));
    expect(named_.failing).toEqual([{ template: 'get', messages: 0, stopped: true }]);
    const written = await refresher.templateEffect(OWNER, snapshot({ before: set(PAY), after: set(PAY, odd), written: ['get'] }));
    expect(written.failing[0]).toMatchObject({ template: 'get', stopped: true });
    expect(regex.runs.has(odd.pattern)).toBe(false);
  });

  it.each(['closed', 'busy', 'worker_failure'] as const)('throws when the executor answers %s, and keeps nothing', async (code) => {
    messages('PAY 1 THB');
    await ingest(set(PAY));
    regex.failing.set(PAY.pattern, code);
    const taken = snapshot({ before: set(PAY), after: set(PAY), written: ['pay'] });
    await expect(refresher.templateEffect(OWNER, taken)).rejects.toThrow(RegexExecutionError);
    regex.failing.clear();
    await expect(refresher.templateEffect(OWNER, taken)).resolves.toMatchObject({ failing: [] });
  });

  it('checks again after failures when asked to', async () => {
    eight();
    await ingest(set());
    regex.failing.set(PAY.pattern, 'timeout');
    regex.failures = 5;
    const taken = snapshot({ before: set(), after: set(PAY), written: ['pay'] });
    const first = await refresher.templateEffect(OWNER, taken);
    expect(first.failing).toHaveLength(1);
    expect(await refresher.templateEffect(OWNER, taken)).toBe(first);
    expect((await refresher.templateEffect(OWNER, taken, { retryFailed: true })).failing).toEqual([]);
  });
});

describe('template check: unknown readings and limits', () => {
  it('knows nothing of a message whose earlier template failed, although a later one reads it', async () => {
    messages('PAY 1 THB');
    await ingest(set());
    regex.failing.set(PAY.pattern, 'timeout');
    const effect = await refresher.templateEffect(OWNER, snapshot({ before: set(), after: set(PAY, ANY), written: ['any'] }));
    expect(effect.newlyRead.count).toBe(0);
    expect(effect.notChecked).toBe(1);
  });

  it('keeps what an earlier template read when a later one fails', async () => {
    messages('PAY 1 THB');
    await ingest(set());
    regex.failing.set(ANY.pattern, 'timeout');
    const effect = await refresher.templateEffect(OWNER, snapshot({ before: set(), after: set(PAY, ANY), written: ['pay'] }));
    expect(effect.newlyRead.count).toBe(1);
    expect(effect.notChecked).toBe(1);
  });

  it('shows 15 examples at most', async () => {
    const currencies = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'];
    const all = currencies.map((c) => named(c, `PAY (?<original_amount>\\d+) (?<original_currency>${c})`));
    messages(...currencies.flatMap((c) => [`PAY 1 ${c}`, `PAY 2 ${c}`, `PAY 3 ${c}`]));
    const effect = await check(set(), set(...all), currencies);
    expect(effect.newlyRead.count).toBe(18);
    expect(effect.newlyRead.examples).toHaveLength(15);
  });
});

describe('template check: token and cache', () => {
  it('changes with every input and only then', async () => {
    messages('PAY 1 THB');
    await ingest(set(PAY));
    const write = { before: set(PAY), after: set(PAY, GET), written: ['get'] };
    const token = snapshot(write).token;
    expect(snapshot(write).token).toBe(token);
    expect(snapshotWrite(store, 'u-other', CHAT, { action: 'upsert', ...write }).token).not.toBe(token);
    expect(snapshot({ ...write, action: 'reactivate' }).token).not.toBe(token);
    expect(snapshot({ ...write, after: set(PAY) }).token).not.toBe(token);
    expect(snapshot({ ...write, written: [] }).token).not.toBe(token);
    const distinct = new Set([token]);
    const step = (change: () => void): void => {
      change();
      distinct.add(snapshot(write).token);
    };
    step(() => db.prepare('UPDATE ledger_messages SET text = ?').run('PAY 2 THB'));
    step(() => db.prepare('UPDATE ledger_sources SET timezone = ?').run('UTC'));
    step(() => db.prepare('UPDATE ledger_transactions SET base_amount = 999').run());
    step(() => db.prepare(`
      INSERT INTO ledger_messages (owner, source, message_id, created_at_ms, text, imported, first_seen_at)
      SELECT owner, source, 'm2', created_at_ms, text, 0, first_seen_at FROM ledger_messages`).run());
    expect(distinct.size).toBe(5);
  });

  it('runs one check for equal tokens', async () => {
    messages('PAY 1 THB');
    await ingest(set(PAY));
    const taken = snapshot({ before: set(PAY), after: set(PAY), written: ['pay'] });
    await refresher.templateEffect(OWNER, taken);
    const runs = regex.total;
    await refresher.templateEffect(OWNER, taken);
    expect(regex.total).toBe(runs);
    await refresher.templateEffect(OWNER, snapshot({ before: set(PAY), after: set(PAY, GET), written: ['get'] }));
    await refresher.templateEffect(OWNER, taken);
    expect(regex.total).toBeGreaterThan(runs + 1);
  });

  it('close waits for a running check', async () => {
    messages('PAY 1 THB');
    await ingest(set(PAY));
    let done = false;
    const running = refresher.templateEffect(OWNER, snapshot({ before: set(PAY), after: set(PAY) })).then(() => { done = true; });
    await refresher.close();
    await running;
    expect(done).toBe(true);
  });
});

describe('template check: merchants', () => {
  const AT = named('at', 'AT (?<merchant>\\S+) (?<original_amount>\\d+) (?<original_currency>[A-Z]{3})');
  const FIRST = named('at', 'AT (?<merchant>\\S)\\S* (?<original_amount>\\d+) (?<original_currency>[A-Z]{3})');
  const addCafe = (categories = ['internal transfer']): void => {
    store.addMerchant(OWNER, { name: 'Cafe', patterns: ['cafe'], categories }, {});
  };

  it('shows the state that the merchants give', async () => {
    addCafe();
    messages('AT cafe 1 THB');
    expect((await check(set(), set(AT), ['at'])).newlyRead.examples[0].values).toMatchObject({ merchant_code: 'cafe', state: 'auto' });
    const { changed } = await check(set(AT), set(FIRST), ['at']);
    expect(changed).toMatchObject([{ before: { state: 'auto' }, after: { merchant_code: 'c', state: 'unidentified' } }]);
  });

  it('is outdated by a merchant that would change it', async () => {
    store.addCategory(OWNER, 'Food', {});
    messages('AT cafe 1 THB');
    await ingest(set());
    const write = { before: set(), after: set(AT), written: ['at'] };
    const { token } = snapshot(write);
    expect(snapshot(write).token).toBe(token);
    addCafe();
    const outdated = snapshot(write).token;
    expect(outdated).not.toBe(token);
    store.updateMerchant(OWNER, 'Cafe', { categories: ['Food'] }, {});
    const another = snapshot(write).token;
    expect(another).not.toBe(outdated);
    // The name of a category is not in the effect.
    store.renameCategory(OWNER, 'Food', 'Meals', {});
    expect(snapshot(write).token).toBe(another);
  });
});
