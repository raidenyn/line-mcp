import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'crypto';
import {
  TOOL, alert, compare, fetched, line, ofA, ok, refused, saved, start, state, stop, type Args, type Body,
} from './statement-test-support';

beforeEach(() => start(() => Promise.resolve(null)));
afterEach(stop);

const items = (body: Body): Body[] => body.items as Body[];
const entryOf = (item: Body): Body => item.entry as Body;
const entryIdOf = (body: Body, amount: string): string =>
  entryOf(items(body).find((item) => entryOf(item)?.billed_amount === amount)!).entry_id as string;
const shown = (body: Body): unknown[] => items(body).map(({ result, reasons, transactions, link }) => ({
  result, reasons, link, transactions: (transactions as Body[]).map((row) => row.id),
}));

/** The bill of card A with its saved entries, as another preview would send it. */
function billOf(amounts: string[]): Body {
  const entries = amounts.map((amount) => line(amount));
  const total = amounts.reduce((sum, amount) => sum + Number(amount), 0).toFixed(2);
  return {
    account_id: state.bank, statement_date: '2027-01-05', currency: 'THB', period_from: '2026-12-06', period_to: '2027-01-05',
    period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: total,
    sections: [{ card_id: state.cardA, opening_balance: '0.00', closing_balance: total, entries }],
  };
}

async function stageAmounts(statementId: string, amounts: string[]): Promise<Body> {
  const statement = billOf(amounts);
  const preview = await ok(TOOL, { action: 'preview', statement, statement_id: statementId });
  return ok(TOOL, {
    action: 'stage', statement, statement_id: statementId, expected_revision: preview.current_revision,
    validation_token: (preview.replacement as Body).validation_token, idempotency_key: randomUUID(),
  });
}

const addEntry = async (statementId: string, entryId: string): Promise<Body> => {
  const token = (await compare(statementId)).comparison_token;
  return ok('add_transactions', {
    statement_id: statementId, comparison_token: token, entries: [{ entry_id: entryId }], idempotency_key: randomUUID(),
  });
};

const linkEntry = async (statementId: string, entryId: string, transactionId: string): Promise<Body> => {
  const token = (await compare(statementId)).comparison_token;
  return ok(TOOL, {
    action: 'link', statement_id: statementId, comparison_token: token, idempotency_key: randomUUID(),
    links: [{ entry_id: entryId, transaction_id: transactionId }],
  });
};

describe('active version scenario 1: staging', () => {
  it('leaves the version in force for every read, comparison, link and addition', async () => {
    alert('120.00');
    alert('300.00');
    const id = await ofA(line('120.00'), line('90.00', 'Bakery'), line('300.00'));
    const paid = await fetched();
    const [first, third] = [12000, 30000].map((amount) => paid.find((row) => row.amount === amount)!);
    const before = await compare(id);
    await linkEntry(id, entryIdOf(before, '120.00'), first.id as string);
    const linked = await compare(id);

    const staged = await stageAmounts(id, ['121.00', '90.00', '300.00']);
    expect(staged).toMatchObject({ statement_id: id, reused: false, staged: { version: 2, state: 'open', problems: [] } });
    expect(shown(await compare(id))).toEqual(shown(linked));

    await addEntry(id, entryIdOf(linked, '90.00'));
    await linkEntry(id, entryIdOf(linked, '300.00'), third.id as string);
    const after = await compare(id);
    expect(items(after).filter((item) => item.result === 'prior_decision')).toHaveLength(3);

    const current = await ok(TOOL, { action: 'get', statement_id: id });
    expect((current.entries as Body[]).map((entry) => entry.billed_amount)).toEqual(['120.00', '90.00', '300.00']);
    expect((current.statement as Body).staged).toEqual(staged.staged);
    const next = await ok(TOOL, { action: 'get', statement_id: id, version_id: (staged.staged as Body).version_id });
    expect((next.entries as Body[]).map((entry) => entry.billed_amount)).toEqual(['121.00', '90.00', '300.00']);

    const listed = await ok(TOOL, { action: 'list' });
    expect((listed.statements as Body[])[0].staged).toEqual(staged.staged);
    const discard: Args = {
      action: 'discard', statement_id: id, version_id: (staged.staged as Body).version_id,
      expected_revision: staged.revision, idempotency_key: 'discard-1',
    };
    const gone = await ok(TOOL, discard);
    expect(await ok(TOOL, discard)).toEqual(gone);
    expect(await refused(TOOL, { ...discard, idempotency_key: 'discard-2', expected_revision: gone.revision }))
      .toMatchObject({ details: { reason: 'nothing_staged' } });
  });
});

describe('active version scenario 1: two bills that share a day', () => {
  it('blocks both until the owner confirms them, and then links and adds on each', async () => {
    alert('120.00');
    const day = { transaction_date: '2026-12-06', posting_date: '2026-12-06' };
    const first = await ofA(line('120.00'), line('90.00', 'Bakery'));
    const second = await saved([[state.cardA, [line('70.00', 'Grocer', day)]]], {
      statement_date: '2026-12-06', period_from: '2026-11-06', period_to: '2026-12-06',
    });
    const [paid] = await fetched();
    const before = await compare(first);
    const pair = { entry_id: entryIdOf(before, '120.00'), transaction_id: paid.id };
    const linking: Args = {
      action: 'link', statement_id: first, comparison_token: before.comparison_token, links: [pair], idempotency_key: 'k-1',
    };
    expect(await refused(TOOL, linking)).toMatchObject({ details: { reason: 'blocked', blocked_by: ['overlap'] } });

    const confirm: Args = {
      action: 'confirm_overlap', statement_id: first, comparison_token: before.comparison_token, overlap_ids: [second],
      reason: 'The bank issued two bills.', idempotency_key: 'c-1',
    };
    const answer = await ok(TOOL, confirm);
    expect(answer).toEqual({ statement_id: first, confirmed: [second], automatic_actions: { allowed: true, blocked_by: [] } });
    expect(await ok(TOOL, confirm)).toEqual(answer);
    const after = await compare(first);
    await ok(TOOL, { ...linking, comparison_token: after.comparison_token, idempotency_key: 'k-2' });
    await addEntry(first, entryIdOf(after, '90.00'));
    await addEntry(second, entryIdOf(await compare(second), '70.00'));
    for (const { overlaps } of (await ok(TOOL, { action: 'list' })).statements as Array<{ overlaps: Body[] }>) {
      expect(overlaps).toMatchObject([{ reviewed: true }]);
    }
  });
});

describe('active version scenario 3: an adjustment on the next bill', () => {
  it('adds the posted adjustment and keeps the purchase on its own bill', async () => {
    alert('3485.00', { date: '2026-12-04' });
    const first = await saved([[state.cardA, [line('3485.00', 'Starbucks Silom', {
      transaction_date: '2026-12-04', posting_date: '2026-12-05',
    })]]], { statement_date: '2026-12-05', period_from: '2026-11-06', period_to: '2026-12-05' });
    const [purchase] = await fetched();
    await linkEntry(first, entryIdOf(await compare(first), '3485.00'), purchase.id as string);

    const second = await ofA(line('10.00', 'Starbucks Silom', { transaction_date: '2026-12-04', posting_date: '2026-12-07' }));
    const [item] = items(await compare(second));
    expect(item).toMatchObject({ result: 'statement_only', transactions: [], automatic_action: { action: 'add', allowed: true } });
    await addEntry(second, entryOf(item).entry_id as string);

    const rows = (await ok('list_transactions', { order: 'date' })).transactions as Body[];
    expect(rows.map((row) => [row.amount, (row.statement_links as Body[]).map((link) => link.statement_id)]))
      .toEqual(expect.arrayContaining([['3485.00', [first]], ['10.00', [second]]]));
    expect(rows).toHaveLength(2);
  });
});

describe('active version scenario 3: a purchase on two bills', () => {
  it('keeps the purchase once, and adds the adjustment that the second bill posts', async () => {
    alert('3485.00', { date: '2026-12-04' });
    const day = { transaction_date: '2026-12-04', posting_date: '2026-12-05' };
    const first = await saved([[state.cardA, [line('3485.00', 'Starbucks Silom', day)]]], {
      statement_date: '2026-12-05', period_from: '2026-11-06', period_to: '2026-12-05',
    });
    const [purchase] = await fetched();
    await linkEntry(first, entryIdOf(await compare(first), '3485.00'), purchase.id as string);

    const restated = line('3485.00', 'Starbucks Silom', { ...day, informational: true });
    const adjustment = line('10.00', 'Starbucks Silom', { ...day, posting_date: '2026-12-07' });
    const second = await saved([[state.cardA, [restated, adjustment]]]);
    const before = await compare(second);
    const [shownAgain, posted] = items(before);
    expect(shownAgain).toMatchObject({ result: 'prior_decision', reasons: ['informational'], automatic_action: { allowed: false } });
    expect(posted.result).toBe('statement_only');
    const refusedAddition = await refused('add_transactions', {
      statement_id: second, comparison_token: before.comparison_token, idempotency_key: 'a-0',
      entries: [{ entry_id: entryOf(shownAgain).entry_id }],
    });
    expect(refusedAddition).toMatchObject({ details: { refused: [{ reason: 'not_addable' }] } });

    await ok(TOOL, {
      action: 'link', statement_id: second, comparison_token: before.comparison_token, idempotency_key: 'r-1',
      links: [{ entry_id: entryOf(shownAgain).entry_id, transaction_id: purchase.id, owner_confirmed: true, reason: 'the same' }],
    });
    await addEntry(second, entryOf(posted).entry_id as string);
    const rows = (await ok('list_transactions', { order: 'date' })).transactions as Body[];
    expect(rows.map((row) => row.amount).sort()).toEqual(['10.00', '3485.00']);
    const linked = rows.find((row) => row.amount === '3485.00')!.statement_links as Body[];
    expect(linked.map((link) => link.statement_id)).toEqual([first]);
    expect(items(await compare(second))[0].reasons).toEqual(['informational', 'referenced']);
  });
});
