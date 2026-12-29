import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import {
  TOOL, accounts, added, alert, compare, line, ofA, ok, saved, say, sql, start, startRegex, state, stop, stopRegex,
} from './statement-test-support';
import { adjust, change, corrected, entriesOf, link, linked, purchase, row, type Body } from './settlement-test-support';

beforeAll(startRegex);
afterAll(stopRegex);

beforeEach(async () => {
  await start(vi.fn<() => Promise<number | null>>().mockResolvedValue(null));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stop();
});

/** A purchase in the currency of the bill, linked to the one entry of a bill of card A. */
async function resolvedBill(amount = '50.00'): Promise<{ statementId: string; id: string }> {
  const id = await purchase(amount, { currency: 'THB' });
  const statementId = await ofA(line(amount));
  await link(statementId, id);
  return { statementId, id };
}

interface Closure { closable: boolean; unresolved: Array<{ code: string; count: number | null }> }

const closureOf = async (statementId: string): Promise<Closure> => (await compare(statementId)).closure as Closure;
const codes = async (statementId: string): Promise<string[]> => (await closureOf(statementId)).unresolved.map(({ code }) => code);
/** Without fetching, so that what the test wrote about a source stays. */
const stored = (statementId: string): Closure =>
  state.store.bankStatements.comparison.compare('u-alice', statementId).head.closure as unknown as Closure;
const itemsOf = async (statementId: string): Promise<Body[]> => (await compare(statementId)).items as Body[];
const resolvedOf = async (statementId: string): Promise<boolean[]> => (await itemsOf(statementId)).map((item) => item.resolved as boolean);

describe('closure in a comparison', () => {
  it('counts what two things leave open and marks only those items', async () => {
    const statementId = await ofA(line('50.00'));
    alert('11.00', { merchant: 'Tops' });
    alert('12.00', { merchant: 'Kiosk' });
    expect(await closureOf(statementId)).toEqual({
      closable: false,
      unresolved: [{ code: 'entry_open', count: 1 }, { code: 'transaction_open', count: 2 }, { code: 'linked_difference', count: null }],
    });
    expect(await resolvedOf(statementId)).toEqual([false, false, false]);
  });

  it('is closable when every condition holds', async () => {
    const { statementId } = await resolvedBill();
    expect(await closureOf(statementId)).toEqual({ closable: true, unresolved: [] });
    expect(await resolvedOf(statementId)).toEqual([true]);
  });

  it('names a failed fetch until it works again, with every item resolved', async () => {
    const { statementId } = await resolvedBill();
    const before = (await compare(statementId)).comparison_token;
    state.lineDown = true;
    expect(await closureOf(statementId)).toEqual({ closable: false, unresolved: [{ code: 'refresh_failed', count: null }] });
    expect(await resolvedOf(statementId)).toEqual([true]);
    expect((await compare(statementId)).comparison_token).not.toBe(before);
  });
});

describe('statement and evidence of a closure', () => {
  const messages = (set: string, id: string): void => {
    sql((db) => db.prepare(`UPDATE ledger_messages SET ${set} WHERE transaction_id = ?`).run(id));
  };
  const source = (set: string): void => { sql((db) => db.prepare(`UPDATE ledger_sources SET ${set}`).run()); };

  it.each<[string, (bill: { statementId: string; id: string }) => Promise<void> | void]>([
    ['overlap', async () => {
      await saved([[state.cardA, [line('1.00', 'Fee', { transaction_date: '2026-12-20', posting_date: '2026-12-21' })]]],
        { statement_date: '2027-01-06', period_to: '2027-01-06' });
    }],
    ['staged_version', ({ statementId }) => {
      sql((db) => db.prepare('UPDATE ledger_statements SET staged_version = 1 WHERE id = ?').run(statementId));
    }],
    ['refresh_failed', () => source(`last_error = '{"code":"unavailable","message":"down","at":1}'`)],
    ['not_caught_up', () => source('last_caught_up_at = NULL')],
    ['unread_messages', () => source(`unread_since = ${Date.parse('2026-12-10T00:00:00Z')}`)],
    ['failed_read', ({ id }) => messages('reread_failed_at = 1', id)],
    ['deferred_read', ({ id }) => messages('reread_due = 1', id)],
  ])('has exactly %s', async (code, arrange) => {
    const bill = await resolvedBill();
    await compare(bill.statementId);
    await arrange(bill);
    expect(stored(bill.statementId).unresolved).toEqual([{ code, count: null }]);
  });

  it('is closable with a message of the period that no template reads', async () => {
    const { statementId } = await resolvedBill();
    say('Your card is ready', Date.parse('2026-12-12T05:00:00Z'));
    expect((await closureOf(statementId)).closable).toBe(true);
  });
});

describe('entries of a closure', () => {
  it('has a linked payment without a value', async () => {
    const { statementId } = await linked();
    expect(await codes(statementId)).toContain('not_at_billed_amount');
  });

  it.each(['hidden_link', 'duplicate_link'])('has %s and no other code', async (code) => {
    const { statementId, id } = await resolvedBill();
    const other = await purchase('1.00', { currency: 'THB', date: '2026-11-01' });
    change(id, code === 'hidden_link' ? 'hidden = 1' : `duplicate_of = '${other}'`);
    expect(await codes(statementId)).toEqual([code]);
  });

  it('has a late alert of an added payment until the alert is checked', async () => {
    const statementId = await ofA(line('50.00'));
    const { token, items } = await entriesOf(statementId);
    await ok('add_transactions', {
      statement_id: statementId, comparison_token: token, entries: [{ entry_id: items[0].entry.entry_id }], idempotency_key: randomUUID(),
    });
    const late = await purchase('50.00', { currency: 'THB' });
    expect(await codes(statementId)).toEqual(['possible_double', 'transaction_open']);
    change(late, "state = 'checked'");
    expect(await codes(statementId)).toEqual(['transaction_open']);
  });
});

describe('remaining transactions and those of other days', () => {
  it('asks for an unassigned alert of a searched day before the period', async () => {
    const { statementId } = await resolvedBill();
    alert('11.00', { account: 'x9999', date: '2026-12-05', merchant: 'Tops' });
    const item = (await itemsOf(statementId)).at(-1)!;
    expect([item.result, item.reasons, item.resolved]).toEqual(['ledger_only', ['unassigned'], false]);
    expect(await codes(statementId)).toEqual(['transaction_open']);
  });

  it('asks for an alert known only by its account, and not for one of another card', async () => {
    const { statementId } = await resolvedBill();
    await accounts({ action: 'update_account', account_id: state.bank, identifier: 'x1234' });
    alert('11.00', { account: 'x1234', merchant: 'Tops' });
    expect(await codes(statementId)).toEqual(['transaction_open']);
    alert('12.00', { account: 'x2222', merchant: 'Kiosk' });
    expect((await itemsOf(statementId)).some((item) => item.transactions[0]?.amount === '12.00')).toBe(false);
  });

  it('asks for both sides of a refund pair', async () => {
    const { statementId } = await resolvedBill();
    const paid = await purchase('11.00', { currency: 'THB', merchant: 'Tops' });
    const back = await added('11.00', 'Refund');
    sql((db) => db.prepare(`
      INSERT INTO ledger_refund_pairs (purchase, credit, owner, paired_at) VALUES (?, ?, 'u-alice', 1)
    `).run(paid, back));
    expect((await closureOf(statementId)).unresolved).toContainEqual({ code: 'transaction_open', count: 2 });
  });

  /** A bill of one entry dated before its period, added, linked and then unlinked: its payment and the statement. */
  async function addedThenUnlinked(): Promise<{ statementId: string; id: string; linkId: string }> {
    const statementId = await ofA(line('50.00', 'Starbucks Silom', { transaction_date: '2026-12-04', posting_date: '2026-12-07' }));
    const { token, items } = await entriesOf(statementId);
    const answer = await ok('add_transactions', {
      statement_id: statementId, comparison_token: token, entries: [{ entry_id: items[0].entry.entry_id }], idempotency_key: randomUUID(),
    });
    const id = (answer.transactions as Body[])[0].id as string;
    const [linkOfIt] = (await row(id)).statement_links as Body[];
    const unlinked = await entriesOf(statementId);
    await ok(TOOL, {
      action: 'unlink', statement_id: statementId, comparison_token: unlinked.token, link_id: linkOfIt.link_id, expected_revision: 1,
      reason: 'not it', idempotency_key: randomUUID(),
    });
    return { statementId, id, linkId: linkOfIt.link_id as string };
  }

  it('keeps an unlinked payment on its open entry', async () => {
    const { statementId } = await addedThenUnlinked();
    const [first] = await itemsOf(statementId);
    expect(first.reasons).toContain('pairing_rejected');
    expect(await codes(statementId)).toContain('entry_open');
  });

  it('lists a payment whose entry a late alert took, outside the period too', async () => {
    const { statementId, id } = await addedThenUnlinked();
    const late = await purchase('50.00', { currency: 'THB', date: '2026-12-07' });
    await link(statementId, late);
    const item = (await itemsOf(statementId)).at(-1)!;
    expect([item.result, item.transactions[0].id, item.resolved]).toEqual(['ledger_only', id, false]);
    expect(await codes(statementId)).toEqual(['transaction_open']);
  });

  it('lists a payment that a replacement took the entry of', async () => {
    const { statementId, id } = await addedThenUnlinked();
    const found = await corrected(statementId, line('99.00', 'Another shop'));
    await ok(TOOL, {
      action: 'activate', statement_id: statementId, confirm_token: found.confirm_token, expected_revision: found.current_revision,
      reason: 'The bank sent a corrected bill.', idempotency_key: randomUUID(),
    });
    expect((await itemsOf(statementId)).map((item) => item.transactions[0]?.id)).toContain(id);
  });
});

describe('open questions and balances of a closure', () => {
  it('has the changed evidence of a hidden and of a marked alert', async () => {
    const { statementId } = await resolvedBill();
    const hidden = await purchase('11.00', { currency: 'THB', merchant: 'Tops' });
    const marked = await purchase('12.00', { currency: 'THB', merchant: 'Kiosk' });
    const kept = await purchase('1.00', { currency: 'THB', date: '2026-11-01' });
    await adjust(hidden, 'hide');
    await ok('classify_transactions', { duplicates: [{ transaction_id: marked, duplicate_of: kept }] });
    change(hidden, 'amount = 1300');
    change(marked, 'amount = 1400');
    expect((await closureOf(statementId)).unresolved).toContainEqual({ code: 'evidence_changed', count: 2 });
  });

  it('counts an investigation that names an entry of the bill and a payment before the period', async () => {
    const { statementId } = await resolvedBill();
    const early = await purchase('11.00', { currency: 'THB', date: '2026-11-01' });
    const [{ entry }] = (await entriesOf(statementId)).items;
    sql((db) => db.prepare(`
      INSERT INTO ledger_investigations (id, owner, transaction_id, entry, reason, evidence, opened_at, opened_by)
      VALUES ('i1', 'u-alice', ?, ?, 'r', 'e', 1, 'owner')
    `).run(early, entry.entry_id));
    expect((await closureOf(statementId)).unresolved).toContainEqual({ code: 'under_investigation', count: 1 });
  });

  it('is a draft with one satang of a difference', async () => {
    const statementId = await saved([[state.cardA, [line('50.00')]]], { closing_balance: '50.01' });
    expect(await codes(statementId)).toEqual(['draft', 'entry_open', 'extracted_difference', 'linked_difference']);
  });

  it('has both differences of amounts that offset each other', async () => {
    const one = await purchase('50.00', { currency: 'THB' });
    const two = await purchase('70.00', { currency: 'THB', account: 'x2222', merchant: 'Tops' });
    const statementId = await saved([[state.cardA, [line('50.00')]], [state.cardB, [line('70.00', 'Tops')]]]);
    await link(statementId, one, 0);
    await link(statementId, two, 1);
    change(one, 'base_amount = 5500');
    change(two, 'base_amount = 6500');
    expect((await closureOf(statementId)).unresolved).toEqual([
      { code: 'not_at_billed_amount', count: 2 }, { code: 'linked_difference', count: null },
    ]);
  });

});
