import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { accounts, line, match, ofA, saved, sql, start, startRegex, state, stop, stopRegex } from './statement-test-support';
import { adjust, change, entriesOf, link, purchase, removeStatement, type Body } from './settlement-test-support';
import { defer, leftOver, resolvedBill } from './deferred-test-support';

beforeAll(startRegex);
afterAll(stopRegex);

describe('the end of a deferral', () => {
  beforeEach(async () => {
    await start(vi.fn<() => Promise<number | null>>().mockResolvedValue(null));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await stop();
  });

  const deferred = (): string[] =>
    sql((db) => db.prepare('SELECT transaction_id FROM ledger_statement_deferrals').pluck().all() as string[]);
  const end = (): string[] => {
    state.store.bankStatements.deferrals.endChanged('u-alice');
    return deferred();
  };
  async function arranged(): Promise<{ statementId: string; id: string }> {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId);
    await defer(statementId, [id]);
    return { statementId, id };
  }

  it.each(['amount = amount + 1', "currency = 'USD'", "date = '2026-12-12'", "direction = 'in'", "corrected_amount = 5, corrected_currency = 'THB', corrected_value_date = '2026-12-10'"])(
    'ends with another fact: %s', async (set) => {
      const { id } = await arranged();
      expect(end()).toEqual([id]);
      change(id, set);
      expect(end()).toEqual([]);
    });

  it.each(['x2222', 'x9999'])('ends when the message names %s', async (identifier) => {
    const { id } = await arranged();
    change(id, `account_identifier = '${identifier}'`);
    expect(end()).toEqual([]);
  });

  it.each([
    'hidden = 1', 'settled_amount = 1100, settled_entry = \'e\'', "purchase_date = '2026-12-09'",
    "settled_amount = 1100, settled_entry = 'e', adopted_amount = 300, adopted_currency = 'USD'",
    // What a link or a deleted statement can leave on a row of a bank message.
    'direct_account = <card B>',
  ])('stays with %s', async (set) => {
    const { id } = await arranged();
    change(id, set.replace('<card B>', `'${state.cardB}'`));
    expect(end()).toEqual([id]);
  });

  it('stays with a link on another bill and its deletion, and ends with a link on its own', async () => {
    const paid = await purchase('50.00', { currency: 'THB' });
    const statementId = await ofA(line('50.00'), line('11.00', 'Kiosk'));
    await link(statementId, paid);
    // Far from the day of the entry of the same amount, so that the payment is left over.
    const id = await leftOver(statementId, '11.00', { date: '2026-12-28' });
    await defer(statementId, [id]);
    state.now = Date.parse('2027-04-10T05:00:00Z');
    const other = await saved([[state.cardA, [line('11.00', 'Tops', { transaction_date: '2027-01-20', posting_date: '2027-01-21' })]]],
      { statement_date: '2027-02-05', period_from: '2027-01-06', period_to: '2027-02-05' });
    await link(other, id);
    expect(end()).toEqual([id]);
    await removeStatement(other);
    expect(end()).toEqual([id]);
    const { items } = await entriesOf(statementId);
    match(items[1].entry.entry_id, id);
    expect(end()).toEqual([]);
  });

  it('ends with an assignment', async () => {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId, '11.00', { account: 'x9999' });
    await defer(statementId, [id], { to: 'elsewhere' });
    expect(end()).toEqual([id]);
    await adjust(id, 'assign', { card_id: state.cardB });
    expect(end()).toEqual([]);
  });

  it('ends with the revert of an assignment', async () => {
    const { statementId } = await resolvedBill();
    const id = await leftOver(statementId, '11.00', { account: 'x9999' });
    await adjust(id, 'assign', { card_id: state.cardA });
    await defer(statementId, [id]);
    expect(end()).toEqual([id]);
    await adjust(id, 'revert', {});
    expect(end()).toEqual([]);
  });

  it('leaves the deferrals of another owner', async () => {
    const { id } = await arranged();
    change(id, 'amount = amount + 1');
    state.store.bankStatements.deferrals.endChanged('u-bob');
    expect(deferred()).toEqual([id]);
  });

  it('ends when the card of a payment moves to another account', async () => {
    const { id } = await arranged();
    const made = await accounts({ action: 'add_account', provider: 'line', source_id: 'c-bank', name: 'Other' }) as Body;
    sql((db) => db.prepare('UPDATE ledger_accounts SET parent = ? WHERE id = ?').run(made.account.id, state.cardA));
    expect(end()).not.toContain(id);
  });
});
