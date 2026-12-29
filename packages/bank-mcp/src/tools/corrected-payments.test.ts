/** Correcting the amount or day of a payment and taking it back, through the tools. */
/* eslint-disable @typescript-eslint/no-unsafe-member-access -- tool answers, read as in the tests */
import { randomUUID } from 'crypto';
import { RATE_RETRY_MS } from '../ledger/ledger-store';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  accounts, alert, line, ofA, ok, refused, sql, start, startRegex, state, stop, stopRegex, type Args,
} from './statement-test-support';
import {
  type Body, ADJUST, SECOND, adjust, adjustArgs, change, changing, correct, entryOf, everything, fetchedIds, lastEntry,
  link, pendingCorrection, purchase, removeStatement, retemplate, row,
} from './settlement-test-support';

beforeAll(startRegex);
afterAll(stopRegex);

beforeEach(async () => {
  await start(vi.fn<() => Promise<number | null>>().mockResolvedValue(null));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stop();
});

/** One alert; its id. */
async function one(amount = '120.00', more: Parameters<typeof alert>[1] = {}): Promise<string> {
  const before = await fetchedIds();
  alert(amount, more);
  return (await fetchedIds()).find((id) => !before.includes(id))!;
}

const rows = async (args: Args = {}): Promise<Body[]> => (await ok('list_transactions', args)).transactions as Body[];
const total = async (filter: Args = {}): Promise<Body> => (await ok('analyze_transactions', { filter })).total as Body;
const storeRate = (date: string, rate: number, currency = 'USD'): void => {
  sql((db) => db.prepare(`INSERT OR REPLACE INTO ledger_fx_rates (owner, date, from_currency, to_currency, rate, asked_at)
    VALUES ('u-alice', ?, ?, 'THB', ?, 1)`).run(date, currency, rate));
};

const answered = async (id: string): Promise<void> => {
  await ok('manage_categories', { action: 'add_category', name: 'Food' });
  await ok('classify_transactions', { answers: [{ transaction_id: id, category: 'Food' }] });
};

/** The details of a refused correction; nothing may be stored. */
async function conflict(id: string, correction: Args, revision?: number): Promise<Body> {
  const at = revision ?? (await row(id)).revision as number;
  const before = everything();
  const error = await refused(ADJUST, adjustArgs(entryOf(id, 'correct', at, { correction })));
  expect(error.code).toBe('conflict');
  expect(everything()).toEqual(before);
  return error.details as Body;
}

async function invalid(id: string, correction: Args, field: string): Promise<void> {
  const { revision } = await row(id);
  const before = everything();
  const error = await refused(ADJUST, adjustArgs(entryOf(id, 'correct', revision as number, { correction })));
  expect(error).toMatchObject({ code: 'invalid_argument', details: { field } });
  expect(everything()).toEqual(before);
}

describe('correcting a transaction', () => {
  it('lays the amount over a checked alert and keeps all else', async () => {
    const id = await one();
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    await ok('classify_transactions', {
      answers: [{ transaction_id: id, category: 'Food' }], comments: [{ transaction_id: id, text: 'mine' }],
    });
    const before = await row(id);
    const sum = (await total()).outcome as string;

    const answer = await correct(id, { amount: '125.00' });

    expect(answer).toMatchObject({ transaction_id: id, amount: '125.00', base_amount: '125.00', corrected: { original: { amount: '120.00' } } });
    const after = await row(id);
    expect(after).toMatchObject({
      amount: '125.00', state: before.state, category: 'Food', comment: 'mine', date: before.date,
      occurred_at: before.occurred_at,
    });
    expect(Number((await total()).outcome)).toBeCloseTo(Number(sum) + 5, 2);
  });

  it('corrects added payments, with the same id and origin', async () => {
    const added = (await ok('add_transactions', {
      transactions: [{ account_id: state.bank, date: '2026-12-10', description: 'Lunch', direction: 'out', amount: '120.00', currency: 'THB' }],
      idempotency_key: randomUUID(),
    })).transactions as Body[];
    await correct(added[0].id as string, { amount: '125.00' });
    expect(await row(added[0].id as string)).toMatchObject({ amount: '125.00', origin: 'manual' });
  });

  it('corrects nothing when one entry of the call is refused', async () => {
    const [a, b] = [await one('1.00'), await one('2.00')];
    await adjust(b, 'hide');
    const before = everything();
    const error = await refused(ADJUST, adjustArgs(
      entryOf(a, 'correct', 1, { correction: { amount: '3' } }),
      entryOf(b, 'correct', (await row(b)).revision as number, { correction: { amount: '3' } }),
    ));
    expect(error.code).toBe('conflict');
    expect(everything()).toEqual(before);
  });

  it('asks no source and no rate', async () => {
    const id = await one();
    await row(id);
    const asked = state.asked.length;
    const revision = (await row(id)).revision as number;
    const after = state.asked.length;
    await ok(ADJUST, adjustArgs(entryOf(id, 'correct', revision, { correction: { amount: '1', currency: 'USD' } })));
    expect(state.asked).toHaveLength(after);
    expect(after).toBeGreaterThanOrEqual(asked);
    expect(state.rates).not.toHaveBeenCalled();
  });
});

describe('fields of a correction', () => {
  it('changes only the fields it names, and keeps the message values', async () => {
    const id = await one();
    await correct(id, { amount: '125.00' });
    const first = (await row(id)).corrected.original;
    await correct(id, { date: '2026-12-09', time: '14:30' });
    await correct(id, { amount: '130.00' });
    const after = await row(id);
    expect(after).toMatchObject({ amount: '130.00', currency: 'THB', date: '2026-12-09', occurred_at: Date.parse('2026-12-09T14:30+07:00') });
    expect(after.corrected.original).toEqual(first);
  });

  it('shows no instant for a day without a time, and returns to the own values', async () => {
    const id = await one();
    const own = (await row(id)).occurred_at as number;
    await correct(id, { amount: '130.00', date: '2026-12-09' });
    expect(await row(id)).toMatchObject({ date: '2026-12-09', occurred_at: null });
    await correct(id, { amount: '120.00' });
    expect(await row(id)).toMatchObject({ amount: '120.00', date: '2026-12-09', corrected: { original: { amount: '120.00' } } });
    await correct(id, { date: '2026-12-10' });
    expect(await row(id)).toMatchObject({ corrected: null, occurred_at: own });
  });

  it('corrects the time alone', async () => {
    const id = await one();
    const own = (await row(id)).occurred_at as number;
    await correct(id, { date: '2026-12-10', time: '18:05' });
    expect(await row(id)).toMatchObject({
      occurred_at: Date.parse('2026-12-10T18:05+07:00'), corrected: { original: { occurred_at: own } },
    });
  });

  it('keeps the currency of the correction', async () => {
    const id = await one('10.00', { currency: 'USD' });
    await correct(id, { amount: '350.00', currency: 'THB' });
    await correct(id, { amount: '360' });
    expect(await row(id)).toMatchObject({ amount: '360.00', currency: 'THB' });
  });

  it('takes away the day of a deleted statement', async () => {
    const id = await one();
    const statementId = await ofA(line('120.00', 'Starbucks', { transaction_date: '2026-12-09' }));
    await link(statementId, id);
    await removeStatement(statementId);
    expect((await row(id)).overrides.purchase).not.toBeNull();
    await correct(id, { date: '2026-12-08' });
    expect(await row(id)).toMatchObject({ date: '2026-12-08', overrides: { purchase: null } });
  });

  it('reads the day and time in the timezone of the source', async () => {
    await accounts({
      action: 'add_source', provider: 'line', source_id: 'c-ny', timezone: 'America/New_York', review_from: '2026-05-01',
    });
    const made = await accounts({ action: 'add_account', provider: 'line', source_id: 'c-ny', name: 'NY' });
    const added = (await ok('add_transactions', {
      transactions: [{ account_id: (made.account as Body).id, date: '2026-12-10', description: 'Lunch', direction: 'out', amount: '1.00', currency: 'THB' }],
      idempotency_key: randomUUID(),
    })).transactions as Body[];
    const id = added[0].id as string;
    await correct(id, { date: '2026-12-09', time: '14:30' });
    expect(await row(id)).toMatchObject({ date: '2026-12-09', occurred_at: Date.parse('2026-12-09T14:30-05:00') });
    await invalid(id, { date: '2027-01-12' }, 'adjustments[0].correction.date');
  });

  it('corrects a payment that others are duplicates of', async () => {
    const [id, other] = [await one('120.00'), await one('121.00')];
    await ok('classify_transactions', { duplicates: [{ transaction_id: other, duplicate_of: id }] });
    await correct(id, { amount: '125.00' });
    expect(await row(other)).toMatchObject({ duplicate_of: id });
    expect(await total()).toMatchObject({ outcome: '125.00' });
  });
});

describe('size of a corrected amount', () => {
  it('is limited by the digits of the shown currency, not by four', async () => {
    const id = await one('100', { currency: 'JPY' });
    await correct(id, { amount: '1000000000000' });
    expect(await row(id)).toMatchObject({ amount: '1000000000000', currency: 'JPY' });
  });
});

describe('value of a corrected amount', () => {
  it('is converted at the stored rate of the shown day, and stays through another day', async () => {
    const id = await one();
    storeRate('2026-12-10', 33.835);
    await correct(id, { amount: '10.00', currency: 'USD' });
    expect(await row(id)).toMatchObject({ base_amount: '338.35', rate: '33.835', converted: true });
    await correct(id, { date: '2026-12-09' });
    expect(await row(id)).toMatchObject({ base_amount: '338.35', rate: '33.835' });
  });

  it('takes the rate of the new day when both are named', async () => {
    const id = await one();
    storeRate('2026-12-10', 30);
    storeRate('2026-12-09', 33.835);
    await correct(id, { amount: '10.00', currency: 'USD', date: '2026-12-09' });
    expect(await row(id)).toMatchObject({ base_amount: '338.35' });
  });

  it('is unvalued without a stored rate', async () => {
    const id = await one();
    await correct(id, { amount: '10.00', currency: 'USD' });
    expect(await row(id)).toMatchObject({ base_amount: null, rate: null, converted: false });
  });

  it('does not use an amount that the message states', async () => {
    const id = await one('10.00', { currency: 'USD', after: ' 352.00 THB' });
    storeRate('2026-12-10', 33.835);
    await correct(id, { amount: '12.00' });
    expect(await row(id)).toMatchObject({ base_amount: '406.02' });
  });
});

/** The reasons, by name, in which a row is refused; the call names one row. */
const lists = async (id: string, revision?: number): Promise<Body> => conflict(id, { amount: '1.00' }, revision);

describe('a refused correction', () => {
  const added = async (): Promise<string> => one();

  it('names a stale, a hidden, a marked and a pending row', async () => {
    const stale = await added();
    expect(await lists(stale, 9)).toEqual({ stale: [expect.objectContaining({ current_revision: 1 })] });
    const hidden = await added();
    await adjust(hidden, 'hide');
    expect(Object.keys(await lists(hidden))).toEqual(['hidden']);
    const [marked, other] = [await added(), await added()];
    await ok('classify_transactions', { duplicates: [{ transaction_id: marked, duplicate_of: other }] });
    expect(await lists(marked)).toEqual({ marked_duplicate: [expect.objectContaining({ duplicate_of: other })] });
    const pending = await added();
    pendingCorrection(pending);
    expect(Object.keys(await lists(pending))).toEqual(['correction_pending']);
  });

  it('names a linked row, a settlement left by a deleted statement and a side of a pair', async () => {
    const linkedRow = await added();
    const statementId = await ofA(line('120.00'));
    const linkId = await link(statementId, linkedRow);
    expect(await lists(linkedRow)).toEqual({ linked: [expect.objectContaining({ link_id: linkId, statement_id: statementId })] });
    await removeStatement(statementId);
    change(linkedRow, "settled_amount = 12000, settled_entry = 'e'");
    expect(Object.keys(await lists(linkedRow))).toEqual(['settled']);
    const paid = await one('100.00', { currency: 'USD' });
    const credit = await one('-100.00', { currency: 'USD', date: '2026-12-20' });
    change(credit, "direction = 'in'");
    await ok(ADJUST, adjustArgs(entryOf(paid, 'pair_refund', (await row(paid)).revision as number, {
      refund_id: credit, refund_revision: (await row(credit)).revision,
    })));
    expect(await lists(paid)).toEqual({ paired: [expect.objectContaining({ refund_pair: credit })] });
  });

  it('refuses what changes nothing, also a corrected row named again', async () => {
    const id = await added();
    expect(Object.keys(await conflict(id, { amount: '120', currency: 'THB' }))).toEqual(['no_change']);
    await correct(id, { amount: '125.00' });
    expect(Object.keys(await conflict(id, { amount: '125' }))).toEqual(['no_change']);
  });

  it('gives the first reason that fits', async () => {
    const id = await added();
    const statementId = await ofA(line('120.00'));
    await link(statementId, id);
    change(id, 'hidden = 1');
    expect(Object.keys(await lists(id, 9))).toEqual(['stale']);
    expect(Object.keys(await lists(id))).toEqual(['linked']);
  });

  it('answers refusals before faults that need the ledger', async () => {
    const [a, b] = [await added(), await added()];
    const before = everything();
    const bad = entryOf(a, 'correct', 1, { correction: { date: '1999-01-01' } });
    const stale = entryOf(b, 'correct', 9, { correction: { amount: '1' } });
    expect(await refused(ADJUST, adjustArgs(bad, stale))).toMatchObject({ code: 'conflict' });
    expect(await refused(ADJUST, adjustArgs(bad))).toMatchObject({
      code: 'invalid_argument', details: { field: 'adjustments[0].correction.date' },
    });
    expect(everything()).toEqual(before);
  });
});

describe('invalid corrections', () => {
  it.each<[string, Args, string]>([
    ['nothing', {}, 'correction'],
    ['an unknown field', { amount: '1', note: 'x' }, 'correction.note'],
    ['a currency without an amount', { currency: 'USD' }, 'correction.currency'],
    ['a time without a date', { time: '10:00' }, 'correction.time'],
    ['a number as amount', { amount: 1 }, 'correction.amount'],
    ['an amount of zero', { amount: '0' }, 'correction.amount'],
    ['too many digits', { amount: '1.00001' }, 'correction.amount'],
    ['too many digits for the shown currency', { amount: '1.001' }, 'correction.amount'],
    ['an amount too large for the shown currency', { amount: '1000000000000000' }, 'correction.amount'],
    ['a wrong currency', { amount: '1', currency: 'XXXX' }, 'correction.currency'],
    ['a wrong day', { date: '2026-13-01' }, 'correction.date'],
    ['a wrong time', { date: '2026-12-10', time: '25:00' }, 'correction.time'],
    ['a day before 2000', { date: '1999-12-31' }, 'correction.date'],
    ['a day after tomorrow', { date: '2027-01-12' }, 'correction.date'],
  ])('names %s', async (_name, correction, field) => {
    await invalid(await one(), correction, `adjustments[0].${field}`);
  });

  it('refuses correction on another operation and a correct without one', async () => {
    const id = await one();
    const before = everything();
    expect(await refused(ADJUST, adjustArgs(entryOf(id, 'hide', 1, { correction: { amount: '1' } }))))
      .toMatchObject({ code: 'invalid_argument', details: { field: 'adjustments[0].correction' } });
    expect(await refused(ADJUST, adjustArgs(entryOf(id, 'correct', 1))))
      .toMatchObject({ code: 'invalid_argument', details: { field: 'adjustments[0].correction' } });
    expect(everything()).toEqual(before);
  });
});

describe('own values under a correction', () => {
  it('proposes nothing when an unchanged message is read again', async () => {
    const id = await one();
    await answered(id);
    await correct(id, { amount: '125.00' });
    const before = await row(id);
    await retemplate('<(?<account>\\S+)> PAY (?<original_amount>\\S+) (?<original_currency>\\S+) at (?<merchant>.+?) on (?<date>[0-9-]+)');
    expect(await row(id)).toEqual(before);
  });

  it('keeps the correction over a changed message and reports it', async () => {
    changing({ amount: '122.00' });
    const [id] = await fetchedIds();
    await correct(id, { amount: '125.00' });
    await retemplate(SECOND);
    expect(await row(id)).toMatchObject({
      amount: '125.00', corrected: { original: { amount: '122.00', base_amount: '122.00' } },
      evidence_changed: true, needs_review: true,
    });
  });

  it('keeps it over an accepted proposal of a checked alert', async () => {
    changing({ amount: '122.00' });
    const [id] = await fetchedIds();
    await answered(id);
    await correct(id, { amount: '125.00' });
    await retemplate(SECOND);
    const { correction } = await row(id);
    expect([correction.old_values.amount, correction.new_values.amount]).toEqual(['120.00', '122.00']);
    await ok('classify_transactions', { corrections: [{ correction_id: correction.id, decision: 'accept' }] });
    expect(await row(id)).toMatchObject({ amount: '125.00', corrected: { original: { amount: '122.00' } }, evidence_changed: true });
  });
});

/** A corrected alert whose message then says `set`. */
async function correctedThen(set: string): Promise<string> {
  const id = await one();
  await correct(id, { amount: '125.00' });
  change(id, set);
  return id;
}

describe('message of a corrected alert', () => {
  it.each<[string, string]>([
    ['another amount', 'amount = 100'], ['another currency', "currency = 'USD'"], ['another direction', "direction = 'in'"],
    ['another day', "date = '2026-12-11'"], ['another account', "account_identifier = 'x2222'"],
  ])('reports %s', async (_name, set) => {
    const id = await correctedThen(set);
    expect(await row(id)).toMatchObject({ evidence_changed: true, amount: '125.00' });
    expect((await rows({ filter: { needs_review: true } })).map((found) => found.id)).toContain(id);
  });

  it('is accepted, and reports the next change', async () => {
    const id = await correctedThen('amount = 100');
    await adjust(id, 'accept_evidence');
    expect(await row(id)).toMatchObject({ evidence_changed: false, amount: '125.00' });
    change(id, 'amount = 200');
    expect((await row(id)).evidence_changed).toBe(true);
  });

  it('shows what the message says once reverted', async () => {
    const id = await correctedThen('amount = 100');
    await adjust(id, 'revert');
    expect(await row(id)).toMatchObject({ evidence_changed: false, amount: '1.00', corrected: null });
  });

  it('never reports a corrected added payment', async () => {
    const added = (await ok('add_transactions', {
      transactions: [{ account_id: state.bank, date: '2026-12-10', description: 'Lunch', direction: 'out', amount: '120.00', currency: 'THB' }],
      idempotency_key: randomUUID(),
    })).transactions as Body[];
    await correct(added[0].id as string, { amount: '125.00' });
    change(added[0].id as string, 'amount = 1');
    expect((await row(added[0].id as string)).evidence_changed).toBe(false);
  });
});

describe('history of a correction', () => {
  it('keeps the shown values before and after, also of the revert', async () => {
    const id = await one();
    await correct(id, { amount: '125.00' });
    expect(await lastEntry(id)).toMatchObject({
      operation: 'correct', actor: 'owner', reason: 'r', evidence: 'e',
      old_values: { amount: '120.00', base_amount: '120.00' }, new_values: { amount: '125.00', base_amount: '125.00' },
    });
    expect(Object.keys((await lastEntry(id)).new_values as Body)).not.toContain('settled_entry');
    await adjust(id, 'revert');
    expect(await lastEntry(id)).toMatchObject({
      operation: 'revert', old_values: { amount: '125.00' }, new_values: { amount: '120.00', settled_entry: null },
    });
  });
});

describe('reverting and accepting', () => {
  it('takes the correction, the date of a deleted statement and the assigned card away together', async () => {
    const id = await one('120.00', { account: 'x9999' });
    const statementId = await ofA(line('120.00', 'Starbucks', { transaction_date: '2026-12-09' }));
    await adjust(id, 'assign', { card_id: state.cardA });
    await link(statementId, id);
    await removeStatement(statementId);
    const before = await row(id);
    await correct(id, { amount: '130.00', date: '2026-12-08' });
    const answer = await adjust(id, 'revert');
    expect(answer).toMatchObject({ amount: '120.00', corrected: null });
    const after = await row(id);
    expect(after).toMatchObject({ amount: '120.00', date: '2026-12-10', card: null, corrected: null, evidence_changed: false });
    expect((await rows({ filter: { has_override: true } })).map((found) => found.id)).not.toContain(id);
    expect(before.date).toBe('2026-12-09');
  });

  it('reverts a hidden corrected row and keeps the hiding', async () => {
    const id = await one();
    await correct(id, { amount: '125.00' });
    await adjust(id, 'hide');
    await adjust(id, 'revert');
    expect(await row(id)).toMatchObject({ hidden: true, corrected: null });
    expect(sql((db) => db.prepare('SELECT decision FROM ledger_message_evidence WHERE transaction_id = ?').pluck().all(id))).toEqual(['hidden']);
  });

  it('accepts the evidence of a corrected row beside its assignment', async () => {
    const id = await one('120.00', { account: 'x9999' });
    await adjust(id, 'assign', { card_id: state.cardA });
    await correct(id, { amount: '125.00' });
    change(id, 'amount = 100');
    const answer = await adjust(id, 'accept_evidence');
    expect(answer).toMatchObject({ evidence_changed: false });
    expect(await row(id)).toMatchObject({ amount: '125.00', card: { id: state.cardA } });
  });

  it('raises the revision by one with each change', async () => {
    const id = await one();
    await correct(id, { amount: '125.00' });
    await adjust(id, 'revert');
    expect((await row(id)).revision).toBe(3);
  });

  it('refuses a page token once a row on it is corrected', async () => {
    const id = await one();
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    await ok('manage_merchants', { action: 'add_merchant', name: 'Starbucks', patterns: ['Starbucks*'], categories: ['Food'] });
    const page = await ok('list_transactions', { filter: { state: 'open' } });
    await correct(id, { amount: '125.00' });
    const error = await refused('classify_transactions', { acknowledge: [page.ack_token] });
    expect(error.code).toBe('conflict');
  });

  it('keeps a purchase row that is correctable', async () => {
    const id = await purchase();
    await correct(id, { amount: '101.00' });
    expect(await row(id)).toMatchObject({ amount: '101.00', currency: 'USD' });
  });
});

/** Lets the next read ask for the rates again. */
const later = async (): Promise<void> => {
  state.now += RATE_RETRY_MS;
  await rows();
};

describe('late rate of a corrected amount', () => {
  it('counts at the rate once a refresh gets it, with one entry in the change log', async () => {
    const id = await one();
    state.rates = vi.fn<() => Promise<number | null>>().mockResolvedValueOnce(null).mockResolvedValue(35);
    await correct(id, { amount: '10.00', currency: 'USD' });
    expect(await total()).toMatchObject({ outcome: '0.00' });
    const unvalued = (await ok('analyze_transactions')).unvalued as Body;
    expect(unvalued.totals).toEqual([{ currency: 'USD', count: 1, in: '0.00', out: '10.00' }]);
    await later();
    expect(await row(id)).toMatchObject({ base_amount: '350.00', rate: '35' });
    const kinds = sql((db) => db.prepare('SELECT kind FROM ledger_changes WHERE transaction_id = ?').pluck().all(id)) as string[];
    expect(kinds.filter((kind) => kind === 'valued')).toHaveLength(1);
  });

  it('gives an unvalued message back', async () => {
    const id = await one('5.00', { currency: 'EUR' });
    await correct(id, { amount: '10.00', currency: 'USD' });
    storeRate('2026-12-10', 35);
    await later();
    await adjust(id, 'revert');
    expect(await row(id)).toMatchObject({ amount: '5.00', currency: 'EUR', base_amount: null, corrected: null });
  });

  it('asks for the day that was corrected', async () => {
    const id = await one();
    await correct(id, { amount: '10.00', currency: 'USD' });
    await correct(id, { date: '2026-12-09' });
    storeRate('2026-12-09', 36);
    await later();
    expect(await row(id)).toMatchObject({ base_amount: '360.00', rate: '36' });
  });
});

describe('keys and logs of a correction', () => {
  it('answers a repeated call as before, and refuses its key with another amount', async () => {
    const id = await one();
    const args = adjustArgs(entryOf(id, 'correct', (await row(id)).revision as number, { correction: { amount: '125.00' } }));
    const first = await ok(ADJUST, args);
    expect(await ok(ADJUST, args)).toEqual(first);
    expect((await row(id)).adjustment_history).toHaveLength(1);
    const other = { ...args, adjustments: [{ ...(args.adjustments as Body[])[0], correction: { amount: '126.00' } }] };
    expect(await refused(ADJUST, other)).toMatchObject({ code: 'conflict', details: { reason: 'idempotency_key_reused' } });
  });

  it('writes no reason, evidence, amount or merchant to the log', async () => {
    const logged = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const id = await one('4321.00', { merchant: 'Secretshop' });
    await adjust(id, 'correct', { correction: { amount: '4399.00' }, reason: 'Hidden motive.', evidence: 'Private slip.' });
    expect(logged.mock.calls.map((call) => String(call[0])).join('')).not.toMatch(/motive|Private|4321|4399|432100|439900|Secretshop/);
  });
});
