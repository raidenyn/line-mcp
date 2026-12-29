import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { RegexExecutionError } from '../regex-executor';
import {
  BANK, TOOL, accounts, added, alert, asOwner, close as closeStore, line, ofA, ok, open, refused, say, saved, sql, start, startRegex,
  setUp, state, stop, stopRegex,
} from './statement-test-support';
import {
  abroad, activate, adjust, change, changing, closeBill, closedBill, closingArgs, corrected, entriesOf, everything, fetchedIds, link, linked, purchase,
  removeStatement, retemplate, row, SECOND, statementOf, type Bill, type Body,
} from './settlement-test-support';
import { RATE_RETRY_MS } from '../ledger/ledger-store';
import { defer, itemOf, leftOver, resolvedBill, undefer } from './deferred-test-support';

beforeAll(startRegex);
afterAll(stopRegex);

beforeEach(async () => {
  await start(vi.fn<() => Promise<number | null>>().mockResolvedValue(null));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stop();
});

const reopened = async (statementId: string): Promise<{ state: string; reasons: string[] | null; closed_at: number | null }> => {
  const found = await statementOf(statementId);
  return { state: found.state, reasons: found.reopened?.reasons ?? null, closed_at: found.closed_at };
};
const opened = (...reasons: string[]): object => ({ state: 'open', reasons, closed_at: null });
const stillClosed = (): object => ({ state: 'reconciled', reasons: null, closed_at: state.now });
const refresh = async (): Promise<void> => { await fetchedIds(); };

const classify = (args: Record<string, unknown>): Promise<unknown> => ok('classify_transactions', args);
const food = (): Promise<unknown> => ok('manage_categories', { action: 'add_category', name: 'Food' });
const unlink = async ({ statementId, linkId }: Bill): Promise<unknown> => {
  const { token } = await entriesOf(statementId);
  return ok(TOOL, {
    action: 'unlink', statement_id: statementId, comparison_token: token, link_id: linkId, expected_revision: 1, reason: 'r',
    idempotency_key: randomUUID(),
  });
};
const investigating = async (id: string): Promise<unknown> => ok(TOOL, {
  action: 'investigate', transaction_id: id, expected_revision: (await row(id)).revision, reason: 'r', evidence: 'e', owner_confirmed: true,
  idempotency_key: randomUUID(),
});

/** A closed bill with one more payment, resolved by `before`; then `cause` runs. */
async function closedWith(before: (statementId: string) => Promise<string>): Promise<Bill & { free: string }> {
  const { statementId, id } = await resolvedBill();
  const free = await before(statementId);
  await closeBill(statementId);
  return { statementId, id, linkId: '', free };
}
const hiddenBefore = (statementId: string): Promise<string> =>
  leftOver(statementId).then(async (id) => { await adjust(id, 'hide'); return id; });
const markedBefore = (statementId: string): Promise<string> => leftOver(statementId).then(async (id) => {
  const { items } = await entriesOf(statementId);
  await classify({ duplicates: [{ transaction_id: id, duplicate_of: items[0].transactions[0].id }] });
  return id;
});
const deferredBefore = (statementId: string): Promise<string> =>
  leftOver(statementId).then(async (id) => { await defer(statementId, [id]); return id; });

/** An added payment of the bill, closed. */
async function closedAdded(): Promise<string> {
  const statementId = await ofA(line('50.00'));
  const { token, items } = await entriesOf(statementId);
  await ok('add_transactions', {
    statement_id: statementId, comparison_token: token, entries: [{ entry_id: items[0].entry.entry_id }], idempotency_key: randomUUID(),
  });
  await closeBill(statementId);
  return statementId;
}

/** A closed bill of a purchase whose message a later template reads with another amount. */
async function closedChanging(amount: string): Promise<{ statementId: string; id: string }> {
  const before = await fetchedIds();
  changing({ amount });
  const id = (await fetchedIds()).find((one) => !before.includes(one))!;
  const statementId = await ofA(line('120.00'));
  await link(statementId, id);
  await closeBill(statementId);
  return { statementId, id };
}

/** A closed bill of a purchase abroad that was settled to the billed amount. */
async function settledClosed(): Promise<{ statementId: string; id: string }> {
  const bill = await linked();
  await adjust(bill.id, 'set_settlement', { link_id: bill.linkId });
  await closeBill(bill.statementId);
  return bill;
}

type Cause = () => Promise<string>;
const onClosed = (cause: (bill: Bill) => Promise<unknown>): Cause => async () => {
  const bill = await closedBill();
  await cause(bill);
  return bill.statementId;
};

const MESSAGES: Array<[string, Cause, string[]]> = [
  ['a new alert of the card and period', onClosed(async () => { alert('11.00', { merchant: 'Tops' }); await refresh(); }),
    ['transaction_open']],
  ['another amount of a linked alert', async () => {
    const { statementId } = await closedChanging('125.00');
    await retemplate(SECOND);
    await refresh();
    return statementId;
  }, ['linked_row_changed', 'not_at_billed_amount', 'evidence_changed', 'linked_difference']],
  ['a proposed correction', async () => {
    const { statementId, id } = await closedChanging('125.00');
    await classify({ answers: [{ transaction_id: id, refunded: true }] });
    await retemplate(SECOND);
    await refresh();
    return statementId;
  }, ['correction_pending']],
  ['a late alert of a linked payment', async () => {
    const statementId = await closedAdded();
    alert('50.00');
    await refresh();
    return statementId;
  }, ['possible_double', 'transaction_open']],
];

const STEPS: Array<[string, Cause, string[]]> = [
  ['an unlink', onClosed(unlink), ['linked_row_changed', 'entry_open', 'linked_difference']],
  ['a hidden payment', onClosed(({ id }) => adjust(id, 'hide')), ['hidden_link']],
  ['a marked payment', onClosed(async ({ id }) => {
    const other = await purchase('1.00', { currency: 'THB', date: '2026-11-01' });
    await classify({ duplicates: [{ transaction_id: id, duplicate_of: other }] });
  }), ['duplicate_link']],
  ['a settlement taken back', async () => {
    const bill = await settledClosed();
    await adjust(bill.id, 'unset_settlement');
    return bill.statementId;
  }, ['linked_row_changed', 'not_at_billed_amount', 'linked_difference']],
  ['an original adopted from the entry, with nothing that fails', async () => {
    const bill = await linked(abroad(), await purchase('3495.00', { currency: 'THB' }));
    await closeBill(bill.statementId);
    await adjust(bill.id, 'set_settlement', { link_id: bill.linkId, adopt_original: true, owner_confirmed: true });
    return bill.statementId;
  }, ['linked_row_changed']],
  ['an investigation', onClosed(({ id }) => investigating(id)), ['under_investigation']],
  ['a restored alert', async () => {
    const { statementId, free } = await closedWith(hiddenBefore);
    await adjust(free, 'restore');
    return statementId;
  }, ['transaction_open']],
  ['a mark taken off', async () => {
    const { statementId, free } = await closedWith(markedBefore);
    await classify({ duplicates: [{ transaction_id: free, duplicate_of: null }] });
    return statementId;
  }, ['transaction_open']],
  ['a deferral taken back', async () => {
    const { statementId, free } = await closedWith(deferredBefore);
    await undefer(statementId, [free]);
    return statementId;
  }, ['deferral_ended', 'transaction_open']],
  ['a payment added by hand', onClosed(() => added('3.00', 'Cash')), ['transaction_open']],
  ['an unassigned payment assigned to the card', async () => {
    const { statementId, free } = await closedWith(async (billId) => {
      const id = await leftOver(billId, '11.00', { account: 'x9999' });
      await defer(billId, [id], { to: 'elsewhere' });
      return id;
    });
    await adjust(free, 'assign', { card_id: state.cardA });
    return statementId;
  }, ['deferral_ended', 'transaction_open']],
];

const RECORDS: Array<[string, Cause, string[]]> = [
  ['a linked card moved to another account', onClosed(async () => {
    const source = { provider: 'line', source_id: BANK };
    const made = await accounts({ action: 'add_account', ...source, name: 'Savings' });
    await accounts({ action: 'update_card', card_id: state.cardA, account_id: (made.account as Body).id });
  }), ['linked_row_changed']],
  ['an identifier that brings a payment into scope', async () => {
    const { statementId } = await closedWith(async () => {
      alert('11.00', { account: 'x2222', merchant: 'Tops' });
      await refresh();
      return '';
    });
    await accounts({ action: 'update_card', card_id: state.cardB, identifier: 'x7777' });
    return statementId;
  }, ['transaction_open']],
  ['an overlapping statement', onClosed(async () => saved(
    [[state.cardA, [line('1.00', 'Fee', { transaction_date: '2026-12-20', posting_date: '2026-12-21' })]]],
    { statement_date: '2027-01-06', period_to: '2027-01-06' })), ['overlap']],
  ['the deletion of a bill that held a payment of the period', async () => {
    const { statementId } = await resolvedBill();
    const other = await leftOver(statementId, '11.00', { date: '2027-01-04' });
    state.now = Date.parse('2027-04-10T05:00:00Z');
    const next = await saved([[state.cardA, [line('11.00', 'Tops', { transaction_date: '2027-01-04', posting_date: '2027-01-07' })]]],
      { statement_date: '2027-02-05', period_from: '2027-01-06', period_to: '2027-02-05' });
    await link(next, other);
    await closeBill(statementId);
    await removeStatement(next);
    return statementId;
  }, ['transaction_open']],
];

/** The next bill of the account: the days 6 January to 5 February. */
const nextBill = (...entries: Body[]): Promise<string> =>
  saved([[state.cardA, entries]], { statement_date: '2027-02-05', period_from: '2027-01-06', period_to: '2027-02-05' });
const later = (): void => { state.now = Date.parse('2027-04-10T05:00:00Z'); };
const onDay = (amount: string, day: string): Body => line(amount, 'Fee', { transaction_date: day, posting_date: day });

/** The next bill with one linked purchase, resolved. */
async function resolvedNext(day = '2027-01-20'): Promise<string> {
  const paid = await purchase('7.00', { currency: 'THB', date: day });
  const next = await nextBill(onDay('7.00', day));
  await link(next, paid);
  return next;
}

describe('a closed statement is opened again', () => {
  it.each([...MESSAGES, ...STEPS, ...RECORDS])('by %s', async (_, cause, reasons) => {
    const closing = vi.spyOn(state.store.bankStatements.closing, 'close');
    const statementId = await cause();
    expect(await reopened(statementId)).toEqual(opened(...reasons));
    expect((await statementOf(statementId)).revision).toBe((closing.mock.results[0].value as { revision: number }).revision + 1);
    expect((await statementOf(statementId)).reopened.at).toBe(state.now);
  });

  it('and stays open with its first reasons when the cause goes away, until it is closed again', async () => {
    const { statementId, id } = await closedBill();
    await adjust(id, 'hide');
    await adjust(id, 'restore');
    expect(await reopened(statementId)).toEqual(opened('hidden_link'));
    await closeBill(statementId);
    expect(await reopened(statementId)).toEqual(stillClosed());
  });

  it('when a version is put in force, with the revision of the answer', async () => {
    const { statementId } = await closedBill();
    const review = await corrected(statementId, line('55.00', 'Starbucks Silom'), line('5.00', 'Fee'));
    const answer = await activate(review, true);
    const found = await statementOf(statementId);
    expect([found.state, found.reopened.reasons[0], found.revision]).toEqual(['open', 'version_changed', answer.revision]);
  });

  it('not when its deferred payment is linked on the next bill, which prints another day', async () => {
    const { statementId } = await resolvedBill();
    const free = await leftOver(statementId, '11.00', { date: '2027-01-04' });
    await defer(statementId, [free]);
    await closeBill(statementId);
    state.now = Date.parse('2027-04-10T05:00:00Z');
    const next = await saved([[state.cardA, [line('11.00', 'Tops', { transaction_date: '2027-01-06', posting_date: '2027-01-07' })]]],
      { statement_date: '2027-02-05', period_from: '2027-01-06', period_to: '2027-02-05' });
    await link(next, free);
    expect((await statementOf(statementId)).state).toBe('reconciled');
  });

  it('when a payment is deferred to it', async () => {
    const { statementId } = await resolvedBill();
    const free = await leftOver(statementId, '11.00', { date: '2027-01-04' });
    later();
    const next = await resolvedNext();
    await closeBill(next);
    await defer(statementId, [free]);
    expect(await reopened(next)).toEqual(opened('transaction_open'));
  });

  it('when a deferred payment of it shows another amount', async () => {
    const { statementId, free } = await closedWith(deferredBefore);
    await adjust(free, 'correct', { correction: { amount: '12.00' } });
    expect(await reopened(statementId)).toEqual(opened('deferral_ended', 'transaction_open'));
  });
});

/** Each case runs on a closed bill; the bill and its revision stay. */
const HARMLESS: Array<[string, (bill: Bill) => Promise<unknown>]> = [
  ['a category', async ({ id }) => {
    await food();
    await classify({ answers: [{ transaction_id: id, category: 'Food' }] });
  }],
  ['a tag', async ({ id }) => {
    await ok('manage_categories', { action: 'add_tag', name: 'Trip' });
    await classify({ tags: [{ transaction_ids: [id], add: ['Trip'] }] });
  }],
  ['a comment', ({ id }) => classify({ comments: [{ transaction_id: id, text: 'lunch' }] })],
  ['a refund pair outside the period', async () => {
    alert('11.00', { date: '2026-10-01' });
    alert('-11.00', { date: '2026-10-02' });
    await refresh();
    const { transactions } = await ok('list_transactions', { filter: { date_from: '2026-10-01', date_to: '2026-10-02' } }) as Body;
    const [bought, credit] = [...transactions as Body[]].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    change(credit.id as string, "direction = 'in'");
    await ok('adjust_transactions', {
      adjustments: [{
        transaction_id: bought.id, expected_revision: bought.revision, operation: 'pair_refund', refund_id: credit.id,
        refund_revision: (await row(credit.id as string)).revision, reason: 'r', evidence: 'e',
      }],
      idempotency_key: randomUUID(),
    });
  }],
  ['a failed fetch', async () => { state.lineDown = true; await refresh(); }],
  ['a message that no template reads', async () => { say('Your card is ready', Date.parse('2026-12-12T05:00:00Z')); await refresh(); }],
  ['an alert of another card', async () => { alert('11.00', { account: 'x2222' }); await refresh(); }],
  ['an alert outside the period', async () => { alert('11.00', { date: '2026-10-01' }); await refresh(); }],
  ['a merchant that makes no late alert', async () => {
    await food();
    await ok('manage_merchants', { action: 'add_merchant', name: 'Coffee', patterns: ['Starbucks*'], categories: ['Food'] });
  }],
];

describe('what leaves a closed statement closed', () => {
  it.each(HARMLESS)('is %s', async (_, happen) => {
    const bill = await closedBill();
    const before = await statementOf(bill.statementId);
    await happen(bill);
    expect(await reopened(bill.statementId)).toEqual(stillClosed());
    expect((await statementOf(bill.statementId)).revision).toBe(before.revision);
  });

  it('is a payment unlinked on a later bill that the earlier one had deferred', async () => {
    const { statementId } = await resolvedBill();
    const free = await leftOver(statementId, '11.00', { date: '2027-01-04' });
    await defer(statementId, [free]);
    await closeBill(statementId);
    state.now = Date.parse('2027-04-10T05:00:00Z');
    const next = await saved([[state.cardA, [line('11.00', 'Tops', { transaction_date: '2027-01-04', posting_date: '2027-01-07' })]]],
      { statement_date: '2027-02-05', period_from: '2027-01-06', period_to: '2027-02-05' });
    const linkId = await link(next, free);
    const closedAt = (await statementOf(statementId)).closed_at;
    await closeBill(next);
    await unlink({ statementId: next, linkId, id: free });
    expect((await statementOf(statementId)).closed_at).toBe(closedAt);
    expect((await reopened(next)).state).toBe('open');
  });

  it('is a corrected version that is only staged, and its discard', async () => {
    const { statementId } = await closedBill();
    const closedAt = (await statementOf(statementId)).closed_at;
    const staged = await corrected(statementId, line('55.00', 'Starbucks Silom'), line('5.00', 'Fee'));
    expect(await statementOf(statementId)).toMatchObject({ state: 'reconciled', closed_at: closedAt });
    const gone = await ok(TOOL, {
      action: 'discard', statement_id: statementId, version_id: (await statementOf(statementId)).staged.version_id,
      expected_revision: (await statementOf(statementId)).revision, idempotency_key: randomUUID(),
    }) as Body;
    expect(staged.confirm_token).toBeDefined();
    expect(await statementOf(statementId)).toMatchObject({ state: 'reconciled', closed_at: closedAt, revision: gone.revision });
  });

  it('is what another owner of the same chat does', async () => {
    const { statementId } = await closedBill();
    const before = await statementOf(statementId);
    const mine = { bank: state.bank, cardA: state.cardA, cardB: state.cardB };
    asOwner('u-bob');
    await setUp();
    const theirs = await closedBill();
    await adjust(theirs.id, 'hide');
    asOwner('u-alice');
    Object.assign(state, mine);
    expect(await statementOf(statementId)).toEqual(before);
  });
});

describe('a reopening on several bills', () => {
  it('opens every bill that one write breaks', async () => {
    const { statementId } = await resolvedBill();
    later();
    // Its entry is of the first day of the period, so that it searches days before it.
    const next = await resolvedNext('2027-01-06');
    await closeBill(statementId);
    await closeBill(next);
    // Unassigned, on a day that both bills search.
    alert('11.00', { account: 'x9999', date: '2027-01-05' });
    await refresh();
    expect(await reopened(statementId)).toEqual(opened('transaction_open'));
    expect(await reopened(next)).toEqual(opened('transaction_open'));
  });

  it('passes a deferred payment on when its bill is deleted', async () => {
    const { statementId } = await resolvedBill();
    const free = await leftOver(statementId, '11.00', { date: '2027-01-04' });
    await defer(statementId, [free]);
    await closeBill(statementId);
    const closedAt = state.now;
    later();
    const next = await resolvedNext();
    const paid = await purchase('9.00', { currency: 'THB', date: '2027-02-20' });
    const third = await saved([[state.cardA, [onDay('9.00', '2027-02-20')]]],
      { statement_date: '2027-03-05', period_from: '2027-02-06', period_to: '2027-03-05' });
    await link(third, paid);
    await closeBill(third);
    await removeStatement(next);
    expect(await reopened(third)).toEqual(opened('transaction_open'));
    expect(await reopened(statementId)).toEqual({ state: 'reconciled', reasons: null, closed_at: closedAt });
  });

  it('lets the first two of three bills stay closed after the second defers the payment again', async () => {
    const { statementId } = await resolvedBill();
    const free = await leftOver(statementId, '11.00', { date: '2027-01-04' });
    await defer(statementId, [free]);
    await closeBill(statementId);
    later();
    const next = await resolvedNext();
    const third = await saved([[state.cardA, [onDay('9.00', '2027-02-20')]]],
      { statement_date: '2027-03-05', period_from: '2027-02-06', period_to: '2027-03-05' });
    await defer(next, [free]);
    await closeBill(next);
    expect(await itemOf(third, free)).toBeDefined();
    expect((await reopened(statementId)).state).toBe('reconciled');
    expect((await reopened(next)).state).toBe('reconciled');
  });
});

describe('the edges of a reopening', () => {
  it('answers a repeated closing without closing again', async () => {
    const { statementId, id } = await resolvedBill();
    const args = await closingArgs(statementId);
    const answer = await ok(TOOL, args);
    await adjust(id, 'hide');
    expect(await ok(TOOL, args)).toEqual(answer);
    expect(await reopened(statementId)).toEqual(opened('hidden_link'));
  });

  it('keeps a bill closed when a resolved payment gets its value', async () => {
    const { statementId } = await resolvedBill();
    state.rates = () => Promise.resolve(null);
    const free = await leftOver(statementId, '11.00', { currency: 'USD' });
    await defer(statementId, [free]);
    await closeBill(statementId);
    const closedAt = state.now;
    state.rates = () => Promise.resolve(34);
    state.now += RATE_RETRY_MS;
    await refresh();
    expect((await row(free)).base_amount).toBe('374.00');
    expect(await reopened(statementId)).toEqual({ state: 'reconciled', reasons: null, closed_at: closedAt });
  });

  const judgements = (): ReturnType<typeof vi.spyOn> => vi.spyOn(state.store.bankStatements.comparison, 'standing');

  it('judges nothing in a refresh or a write that changes nothing', async () => {
    const { statementId, id } = await closedBill();
    // Each refresh tries a message that fails again, and asks again for a rate that it did not get.
    const real = state.regex.exec.bind(state.regex);
    vi.spyOn(state.regex, 'exec').mockImplementation((...args) => (args[2].includes('Slow')
      ? Promise.reject(new RegexExecutionError('timeout', 'ledger', 'pay', 'slow')) : real(...args)));
    alert('1.00', { merchant: 'Slow' });
    alert('2.00', { account: 'x2222', currency: 'USD' });
    // The next fetch is due, and reads them.
    state.now += 86_400_000;
    await refresh();
    expect(sql((db) => db.prepare('SELECT COUNT(*) FROM ledger_messages').pluck().get())).toBe(3);
    // Eleven more closed bills that no judgement could read, so one of them would fail the test.
    sql((db) => {
      const closed = db.prepare('SELECT * FROM ledger_statements WHERE id = ?').get(statementId) as Record<string, unknown>;
      const columns = Object.keys(closed);
      const insert = db.prepare(`INSERT INTO ledger_statements (${columns.join()}) VALUES (${columns.map(() => '?').join()})`);
      for (let month = 1; month <= 11; month += 1) {
        const copy = { ...closed, seq: null, id: `${statementId}-${month}`, statement_date: `2025-${String(month).padStart(2, '0')}-05` };
        insert.run(...Object.values(copy));
      }
    });
    const rates = (): unknown[] => sql((db) => db.prepare('SELECT rate, asked_at FROM ledger_fx_rates').all());
    expect(rates()).toMatchObject([{ rate: null }]);
    const spy = judgements();
    state.now += RATE_RETRY_MS;
    await refresh();
    expect(rates()).toEqual([{ rate: null, asked_at: state.now }]);
    // A write that changes no row: a removal of a comment that is not there.
    await classify({ comments: [{ transaction_id: id, text: '' }] });
    expect(spy).not.toHaveBeenCalled();
  });

  it('stores nothing when the judgement fails, and the key works again', async () => {
    const { statementId, id } = await closedBill();
    const args = {
      adjustments: [{ transaction_id: id, expected_revision: (await row(id)).revision, operation: 'hide', reason: 'r', evidence: 'e' }],
      idempotency_key: 'again',
    };
    const before = everything();
    const spy = judgements().mockImplementation(() => { throw new Error('no judgement'); });
    await expect(ok('adjust_transactions', args)).rejects.toThrow();
    expect(everything()).toEqual(before);
    spy.mockRestore();
    await ok('adjust_transactions', args);
    expect(await reopened(statementId)).toEqual(opened('hidden_link'));
  });

  it('shows a closed bill, one opened again and a deferral as before at the next start', async () => {
    const { statementId } = await resolvedBill();
    const free = await leftOver(statementId);
    await defer(statementId, [free]);
    await closeBill(statementId);
    later();
    const other = await resolvedNext();
    // The first bill deferred it to this one, which leaves it to the next.
    await defer(other, [free]);
    await closeBill(other);
    alert('11.00', { date: '2027-01-25' });
    await refresh();
    expect(await reopened(other)).toEqual(opened('transaction_open'));
    const both = async (): Promise<unknown> => [await statementOf(statementId), await statementOf(other), await row(free)];
    const before = await both();
    await closeStore();
    await open();
    expect(await both()).toEqual(before);
  });

  it('opens at the start what was changed beside it', async () => {
    const { statementId, linkId } = await closedBill();
    await closeStore();
    sql((db) => db.prepare("UPDATE ledger_statement_matches SET state = 'rejected' WHERE link_id = ?").run(linkId));
    await open();
    expect((await reopened(statementId)).state).toBe('open');
  });

  it('ends at the start a deferral of an owner without a closed bill', async () => {
    const { statementId } = await resolvedBill();
    const free = await leftOver(statementId);
    await defer(statementId, [free]);
    await closeStore();
    change(free, 'amount = amount + 1');
    await open();
    expect(sql((db) => db.prepare('SELECT COUNT(*) FROM ledger_statement_deferrals').pluck().get())).toBe(0);
  });

  it('opens with the writes turned off', async () => {
    const { statementId } = await closedBill();
    await closeStore();
    await open({ reconciliationWrites: false });
    alert('11.00', { merchant: 'Tops' });
    await refresh();
    expect(await reopened(statementId)).toEqual(opened('transaction_open'));
  });

  it('refuses a closing made with the token from before the opening', async () => {
    const { statementId, id } = await resolvedBill();
    const args = await closingArgs(statementId);
    await closeBill(statementId);
    await adjust(id, 'hide');
    expect((await reopened(statementId)).state).toBe('open');
    const { revision } = await statementOf(statementId);
    expect(await refused(TOOL, args) as Body).toMatchObject({ code: 'conflict', details: { current_revision: revision } });
  });
});
