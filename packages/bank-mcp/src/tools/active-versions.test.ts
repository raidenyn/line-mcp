import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'crypto';
import {
  TOOL, alert, close, compare, fetched, line, ofA, ok, open, refused, saved, sql, start, startRegex, state, stop, stopRegex, type Args, type Body,
} from './statement-test-support';

beforeAll(startRegex);
afterAll(stopRegex);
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

/** A complete bill of the sections, as a preview would send it again. */
function sectionsOf(sections: Array<[string, Body[]]>, more: Body = {}): Body {
  const sum = (entries: Body[]): string => entries.filter((entry) => entry.informational !== true)
    .reduce((total, entry) => total + (entry.direction === 'debit' ? 1 : -1) * Number(entry.billed_amount), 0).toFixed(2);
  return {
    account_id: state.bank, statement_date: '2027-01-05', currency: 'THB', period_from: '2026-12-06', period_to: '2027-01-05',
    period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: sum(sections.flatMap(([, e]) => e)),
    sections: sections.map(([card_id, entries]) => ({ card_id, opening_balance: '0.00', closing_balance: sum(entries), entries })),
    ...more,
  };
}

async function stageBill(statementId: string, statement: Body): Promise<Body> {
  const preview = await ok(TOOL, { action: 'preview', statement, statement_id: statementId });
  return ok(TOOL, {
    action: 'stage', statement, statement_id: statementId, expected_revision: preview.current_revision,
    validation_token: (preview.replacement as Body).validation_token, idempotency_key: randomUUID(),
  });
}

const stageA = (statementId: string, ...entries: Body[]): Promise<Body> => stageBill(statementId, sectionsOf([[state.cardA, entries]]));
const review = (statementId: string, more: Args = {}): Promise<Body> => ok(TOOL, { action: 'activate', statement_id: statementId, ...more });
const confirming = (found: Body, more: Args = {}): Args => ({
  action: 'activate', statement_id: found.statement_id, confirm_token: found.confirm_token, expected_revision: found.current_revision,
  reason: 'The bank sent a corrected bill.', idempotency_key: randomUUID(), ...more,
});
const activate = (found: Body, more: Args = {}): Promise<Body> => ok(TOOL, confirming(found, more));
const linkItems = (body: Body): Body[] => items(body).filter((item) => item.link_id !== undefined);
/** The decision about the link of a transaction, taken from a review. */
const itemOf = (found: Body, transaction: string): Body => linkItems(found).find((item) => (item.transaction as Body).id === transaction)!;
const moveTo = (found: Body, transaction: string, candidate = 0): Body => {
  const item = itemOf(found, transaction);
  return { link_id: item.link_id, entry_id: (item.candidates as Body[])[candidate].entry_id };
};
const dropOf = (found: Body, transaction: string): Body => ({ link_id: itemOf(found, transaction).link_id, drop: true });
const listedRows = async (): Promise<Body[]> => (await ok('list_transactions', { order: 'date' })).transactions as Body[];
const linksOf = async (): Promise<Array<[unknown, number]>> =>
  (await listedRows()).map((row) => [row.id, (row.statement_links as Body[]).length]);
const current = async (statementId: string): Promise<Body> => (await ok(TOOL, { action: 'get', statement_id: statementId })).statement as Body;
const total = async (): Promise<string> =>
  (await listedRows()).reduce((sum, row) => sum + Number(row.amount), 0).toFixed(2);

/** A bill of linked payments of the amounts, one entry each; the statement and the transactions in the order given. */
async function linkedBill(amounts: string[]): Promise<{ id: string; transactions: string[] }> {
  for (const amount of amounts) alert(amount);
  const id = await ofA(...amounts.map((amount) => line(amount)));
  const paid = await fetched();
  const transactions = amounts.map((amount) => paid.find((row) => row.amount === Number(amount) * 100)!.id as string);
  const before = await compare(id);
  for (const [index, amount] of amounts.entries()) await linkEntry(id, entryIdOf(before, amount), transactions[index]);
  return { id, transactions };
}

describe('active version scenario 1: the review', () => {
  it('has two cards, equal entries, the decisions and an overlap that the call confirms', async () => {
    const day = { transaction_date: '2026-12-06', posting_date: '2026-12-06' };
    const { id, transactions: [coffee, tea] } = await linkedBill(['120.00', '130.00']);
    await stageBill(id, sectionsOf([
      [state.cardA, [line('120.00'), line('130.00', 'Starbucks Silom', { posting_date: '2026-12-12' })]],
      [state.cardB, [line('7.00', 'Bus'), line('7.00', 'Bus'), line('7.00', 'Bus')]],
    ], { period_from: '2026-12-06' }));
    const other = await saved([[state.cardA, [line('70.00', 'Grocer', day)]]], {
      statement_date: '2026-12-06', period_from: '2026-11-06', period_to: '2026-12-06',
    });
    const found = await review(id);
    expect(found).toMatchObject({
      changes: { unchanged: 1, removed: 1, added: 4 }, links: { kept: 1, to_review: 1 }, blocked_by: [],
      overlaps: [{ statement_id: other }], next_cursor: null,
    });
    expect(items(found).map((item) => item.kind)).toEqual(['link', 'entry_added', 'entry_added', 'entry_added', 'entry_added']);
    expect(await refused(TOOL, confirming(found, { decisions: [moveTo(found, tea)] })))
      .toMatchObject({ details: { reason: 'overlap_unreviewed', statement_ids: [other] } });
    const answer = await activate(found, { decisions: [moveTo(found, tea)], overlap_ids: [other] });
    expect(answer).toMatchObject({ kept: 1, moved: [{ transaction_id: tea }], dropped: [], overlaps_confirmed: [other] });
    expect(await current(id)).toMatchObject({ version: 2, overlaps: [{ reviewed: true }] });
    expect((await linksOf()).filter(([, count]) => count === 1).map(([row]) => row).sort()).toEqual([coffee, tea].sort());
  });

  it.each<[string, (id: string) => Promise<unknown>, Body]>([
    ['a link', async (id) => {
      alert('300.00');
      await fetched();
      const paid = (await listedRows()).find((row) => row.amount === '300.00')!;
      await linkEntry(id, entryIdOf(await compare(id), '300.00'), paid.id as string);
    }, { reason: 'stale_token' }],
    ['a change of a linked transaction', async () => {
      sql((db) => db.prepare("UPDATE ledger_transactions SET amount = amount + 1 WHERE merchant_code = 'Starbucks'").run());
    }, { reason: 'stale_token' }],
    // Another staged version has raised the revision of the statement, which is answered first.
    ['another staged version', (id) => stageA(id, line('120.00'), line('90.00', 'Cake')), { current_revision: 3 }],
  ])('is stale after %s, and the version in force and its links stay', async (_name, change, reason) => {
    alert('120.00');
    const id = await ofA(line('120.00'), line('300.00'));
    const [paid] = await fetched();
    await linkEntry(id, entryIdOf(await compare(id), '120.00'), paid.id as string);
    await stageA(id, line('120.00'), line('90.00', 'Bakery'));
    const found = await review(id);
    await change(id);
    const links = await linksOf();
    const error = await refused(TOOL, confirming(found));
    expect(error.details).toMatchObject(reason);
    expect(await current(id)).toMatchObject({ version: 1 });
    expect(await linksOf()).toEqual(links);
  });

  it('gives each item of several pages once, and refuses the next page after a change', async () => {
    const { id } = await linkedBill(['120.00', '130.00', '140.00']);
    await stageA(id, line('121.00'), line('131.00'), line('141.00'));
    const seen: unknown[] = [];
    let cursor: unknown;
    let page = await review(id, { limit: 2 });
    for (;;) {
      seen.push(...items(page).map((item) => [item.kind, entryOf(item).entry_id]));
      cursor = page.next_cursor;
      if (cursor === null) break;
      page = await review(id, { limit: 2, cursor });
    }
    expect(seen).toHaveLength(6);
    expect(new Set(seen.map((one) => JSON.stringify(one))).size).toBe(6);
    const first = await review(id, { limit: 2 });
    await stageA(id, line('122.00'));
    expect(await refused(TOOL, { action: 'activate', statement_id: id, limit: 2, cursor: first.next_cursor }))
      .toMatchObject({ details: { reason: 'stale_token' } });
  });
});

describe('active version scenario 2: the switch', () => {
  async function switched() {
    const { id, transactions: [coffee, tea, gone] } = await linkedBill(['120.00', '130.00', '140.00']);
    await stageA(id, line('120.00'), line('130.00', 'Starbucks Silom', { posting_date: '2026-12-12' }), line('50.00', 'Bakery'));
    const found = await review(id);
    const call = confirming(found, { decisions: [moveTo(found, tea), dropOf(found, gone)] });
    return { id, coffee, tea, gone, call, count: (await listedRows()).length, sum: await total() };
  }

  it('moves, keeps and drops, and leaves the payments and the total', async () => {
    const { id, coffee, tea, gone, call, count, sum } = await switched();
    const answer = await ok(TOOL, call);
    expect(answer).toMatchObject({
      statement_id: id, version: 2, kept: 1, moved: [{ kind: 'link', transaction_id: tea }],
      dropped: [{ kind: 'link', transaction_id: gone, still_counted: false }],
    });
    expect(Object.fromEntries(await linksOf())).toEqual({ [coffee]: 1, [tea]: 1, [gone]: 0 });
    expect([(await listedRows()).length, await total()]).toEqual([count, sum]);
  });

  it('answers a repeat with its key the same, also after a restart, and refuses a new key', async () => {
    const { call } = await switched();
    const answer = await ok(TOOL, call);
    expect(await ok(TOOL, call)).toEqual(answer);
    await close();
    await open();
    expect(await ok(TOOL, call)).toEqual(answer);
    expect(await refused(TOOL, { ...call, idempotency_key: 'another' }))
      .toMatchObject({ details: { current_revision: answer.revision } });
  });

  it('adds nothing again for an old entry id, and answers a repeat of an addition with its key', async () => {
    const day = { transaction_date: '2026-12-08', posting_date: '2026-12-09' };
    const id = await ofA(line('90.00', 'Bakery', day));
    const before = await compare(id);
    const addition = {
      statement_id: id, comparison_token: before.comparison_token, entries: [{ entry_id: entryIdOf(before, '90.00') }],
      idempotency_key: 'add-1',
    };
    const added = await ok('add_transactions', addition);
    await stageA(id, line('90.00', 'Bakery', day), line('10.00', 'Water', day));
    await activate(await review(id));
    expect(await ok('add_transactions', addition)).toEqual(added);
    expect(await refused('add_transactions', { ...addition, idempotency_key: 'add-2' }))
      .toMatchObject({ code: 'not_found' });
    expect(await listedRows()).toHaveLength(1);
  });
});

describe('active version scenario 3: a message read anew and a misread bill', () => {
  const changed = async (): Promise<{ id: string; transaction: string }> => {
    const { id, transactions: [transaction] } = await linkedBill(['120.00']);
    await stageA(id, line('120.00'), line('50.00', 'Bakery'));
    sql((db) => db.prepare('UPDATE ledger_transactions SET amount = 9900 WHERE id = ?').run(transaction));
    return { id, transaction };
  };

  it('needs the owner for the new amount, who drops the link', async () => {
    const { id, transaction } = await changed();
    const found = await review(id);
    expect(linkItems(found)).toMatchObject([{ reasons: ['evidence_changed'] }]);
    expect(await activate(found, { decisions: [dropOf(found, transaction)] })).toMatchObject({ dropped: [{}] });
  });

  it('refuses a move to an entry of another amount', async () => {
    const { id, transaction } = await changed();
    const found = await review(id);
    const other = (await review(id)).items as Body[];
    const target = entryOf(other.find((item) => item.kind === 'entry_added')!).entry_id;
    expect(await refused(TOOL, confirming(found, { decisions: [{ link_id: itemOf(found, transaction).link_id, entry_id: target }] })))
      .toMatchObject({ details: { refused: [{ reason: 'amount_differs' }] } });
  });

  it('keeps a purchase that the corrected bill misread until the owner hides it, then adds the corrected one', async () => {
    const id = await ofA(line('1000.00', 'Bakery'));
    const misread = ((await addEntry(id, entryIdOf(await compare(id), '1000.00'))).transactions as Body[])[0].id as string;
    await stageA(id, line('100.00', 'Bakery'));
    const found = await review(id);
    expect(linkItems(found)).toMatchObject([{ added_from_statement: true, candidates_total: 1 }]);
    const answer = await activate(found, { decisions: [dropOf(found, misread)] });
    expect(answer).toMatchObject({ dropped: [{ still_counted: true }] });
    expect(await total()).toBe('1000.00');
    await ok('adjust_transactions', {
      adjustments: [{
        transaction_id: misread, expected_revision: (answer.dropped as Body[])[0].revision, operation: 'hide', reason: 'misread',
        evidence: 'bill',
      }], idempotency_key: 'h-1',
    });
    const [item] = items(await compare(id));
    expect(item).toMatchObject({ result: 'statement_only' });
    await addEntry(id, entryOf(item).entry_id as string);
    expect(await total()).toBe('100.00');
  });

  it('refuses to move a purchase to another card, and after the drop and a hide its entry is statement_only', async () => {
    const id = await ofA(line('100.00', 'Bakery'));
    const added = ((await addEntry(id, entryIdOf(await compare(id), '100.00'))).transactions as Body[])[0].id as string;
    await stageBill(id, sectionsOf([[state.cardB, [line('100.00', 'Bakery')]]]));
    const found = await review(id);
    const target = entryOf(items(found).find((item) => item.kind === 'entry_added')!).entry_id;
    expect(await refused(TOOL, confirming(found, { decisions: [{ link_id: itemOf(found, added).link_id, entry_id: target }] })))
      .toMatchObject({ details: { refused: [{ reason: 'wrong_account' }] } });
    const answer = await activate(found, { decisions: [dropOf(found, added)] });
    await ok('adjust_transactions', {
      adjustments: [{
        transaction_id: added, expected_revision: (answer.dropped as Body[])[0].revision, operation: 'hide', reason: 'misread',
        evidence: 'bill',
      }], idempotency_key: 'h-2',
    });
    expect(items(await compare(id))[0]).toMatchObject({ result: 'statement_only' });
  });
});
