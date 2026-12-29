import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { RegexExecutionError } from '../regex-executor';
import {
  BANK, TEMPLATE, TOOL, accounts, alert, asOwner, compare, fetched, line, ok, refused, saved, say, sql, start, stop, startRegex, stopRegex, state,
} from './statement-test-support';
import {
  ADJUST, adjustArgs, change, closeBill, entriesOf, entryOf, everything, link, original, pendingCorrection, purchase, row, statementOf as stored,
} from './settlement-test-support';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

beforeAll(startRegex);
afterAll(stopRegex);

beforeEach(async () => {
  await start(vi.fn<() => Promise<number | null>>().mockResolvedValue(null));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stop();
});

const sumOf = (entries: Body[]): string => entries.filter((e) => e.informational !== true)
  .reduce((total, e) => total + (e.direction === 'debit' ? 1 : -1) * Number(e.billed_amount), 0).toFixed(2);

/** Closing balances that follow from the entries, on openings of zero. */
function retotal(statement: Body): Body {
  for (const section of statement.sections as Body[]) section.closing_balance = sumOf(section.entries as Body[]);
  statement.closing_balance = sumOf((statement.sections as Body[]).flatMap((section) => section.entries as Body[]));
  return statement;
}

function statementOf(sections: Array<[string, Body[]]>, more: Body = {}): Body {
  return retotal({
    account_id: state.bank, statement_date: '2027-01-05', currency: 'THB', period_from: '2026-12-06', period_to: '2027-01-05',
    period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '0.00',
    sections: sections.map(([card_id, entries]) => ({ card_id, opening_balance: '0.00', closing_balance: '0.00', entries })),
    ...more,
  });
}

const usd = (billed: string, more: Body = {}): Body => line(billed, 'Starbucks', { ...original('100.00'), ...more });
const tea = (more: Body = {}): Body => line('120.00', 'Tea', more);
const other = (more: Body = {}): Body => line('50.00', 'Other', more);

/** What each statement was sent as, by its id. */
const sent = new Map<string, Body>();

async function send(statement: Body): Promise<string> {
  const { validation_token } = await ok(TOOL, { action: 'preview', statement });
  const answer = await ok(TOOL, { action: 'save', statement, validation_token, idempotency_key: randomUUID() });
  sent.set(answer.statement_id as string, statement);
  return answer.statement_id as string;
}

const review = (statementId: string): Promise<Body> => ok(TOOL, { action: 'activate', statement_id: statementId }) as Promise<Body>;

type Edit = (statement: Body) => void;
const keep: Edit = () => undefined;

/** Stages the bill that `edit` makes of the one that was sent, and reviews it. */
async function reissue(statementId: string, edit: Edit = keep, spoil: Edit = keep): Promise<Body> {
  const statement = structuredClone(sent.get(statementId)!) as Body;
  edit(statement);
  retotal(statement);
  spoil(statement);
  return stageOf(statementId, statement);
}

async function stageOf(statementId: string, statement: Body): Promise<Body> {
  const preview = await ok(TOOL, { action: 'preview', statement, statement_id: statementId }) as Body;
  await ok(TOOL, {
    action: 'stage', statement, statement_id: statementId, expected_revision: preview.current_revision,
    validation_token: preview.replacement.validation_token, idempotency_key: randomUUID(),
  });
  return review(statementId);
}

/** Sets the billed amount of the entry at a place of the first section. */
const priced = (statement: Body, billed: string, place = 0): void => {
  statement.sections[0].entries[place].billed_amount = billed;
};

interface Base { statementId: string; bought: string; boughtTea: string; links: string[] }

const settleRow = async (id: string, linkId: string, more: Body = {}): Promise<void> => {
  await ok(ADJUST, adjustArgs(entryOf(id, 'set_settlement', (await row(id)).revision as number, { link_id: linkId, ...more })));
};

interface Options { entry?: Body; alert?: Parameters<typeof purchase>; settled?: boolean; more?: Body[] }

/** A linked purchase of 100.00 USD at 3,485.00 on card A with a linked tea of 120.00, and a section of card B. */
async function base(options: Options = {}): Promise<Base> {
  const { entry = usd('3485.00'), alert: bought = [], settled = true, more = [] } = options;
  const first = await purchase(...bought);
  const second = await purchase('120.00', { currency: 'THB', merchant: 'Tea' });
  const statementId = await send(statementOf([[state.cardA, [entry, tea(), ...more]], [state.cardB, [other()]]]));
  const links = [await link(statementId, first, 0), await link(statementId, second, 1)];
  if (settled) await settleRow(first, links[0]);
  return { statementId, bought: first, boughtTea: second, links };
}

/** The base with the purchase billed at 3,495.00 in place of 3,485.00, and whatever else `edit` does. */
function billedAnew(made: Base, edit: Edit = keep, spoil: Edit = keep): Promise<Body> {
  return reissue(made.statementId, (statement) => {
    priced(statement, '3495.00');
    edit(statement);
  }, spoil);
}

const automatic = (found: Body): Body => found.automatic as Body;
const blockedBy = (found: Body): string[] => automatic(found).blocked_by as string[];

/** Drops the links of the review and puts the staged version in force, as the owner would. */
async function activateByOwner(found: Body): Promise<void> {
  const items = (found.items as Body[]).filter((item) => item.link_id !== undefined);
  const decisions = items.map((item) => ({ link_id: item.link_id as string, drop: true }));
  const open = (found.overlaps as Body[] | undefined)?.filter((one) => one.reviewed !== true).map((one) => one.statement_id as string);
  await ok(TOOL, {
    action: 'activate', statement_id: found.statement_id, confirm_token: found.confirm_token, expected_revision: found.current_revision,
    reason: 'corrected', idempotency_key: randomUUID(),
    ...(decisions.length > 0 ? { decisions } : {}), ...(open && open.length > 0 ? { overlap_ids: open } : {}),
  });
}

interface Made { statementId: string }

/** A ledger with the staged version that each reason of a bill comes from. */
const REASONS: Array<[string, () => Promise<Made>, string[]]> = [
  ['a draft of another total', async () => {
    const made = await base();
    await billedAnew(made, keep, (statement) => {
      statement.sections[0].closing_balance = (Number(statement.sections[0].closing_balance) + 2).toFixed(2);
    });
    return made;
  }, ['draft', 'totals_changed']],
  ['an unconfirmed overlap', async () => {
    const made = await base();
    await saved([[state.cardA, [line('7.00', 'Z')]]], { statement_date: '2027-01-04' });
    await billedAnew(made);
    return made;
  }, ['overlap']],
  ['another reference', async () => {
    const made = await base();
    await billedAnew(made, (statement) => { statement.bank_reference = 'R-2'; });
    return made;
  }, ['statement_changed']],
  ['another statement date', async () => {
    const made = await base();
    await billedAnew(made, (statement) => { statement.statement_date = '2027-01-06'; });
    return made;
  }, ['statement_changed']],
  ['another end of the period', async () => {
    const made = await base();
    await billedAnew(made, (statement) => { statement.period_to = '2027-01-04'; });
    return made;
  }, ['statement_changed']],
  ['a section under another card', async () => {
    const made = await base();
    const card = await accounts({ action: 'add_card', provider: 'line', account_id: state.bank, name: 'C', identifier: 'x3333' });
    await billedAnew(made, (statement) => {
      statement.sections.push({ card_id: (card.card as Body).id, opening_balance: '0.00', closing_balance: '0.00', entries: [] });
    });
    return made;
  }, ['statement_changed']],
  ['another original amount', async () => {
    const made = await base();
    await billedAnew(made, (statement) => { statement.sections[0].entries[0].original_amount = '101.00'; });
    return made;
  }, ['entries_changed']],
  ['a baht purchase billed anew', async () => {
    const made = await base();
    await billedAnew(made, (statement) => { priced(statement, '130.00', 1); });
    return made;
  }, ['entries_changed']],
  ['an informational entry billed anew', async () => {
    const made = await base({ more: [line('9.00', 'Note', { ...original('1.00'), informational: true })] });
    await billedAnew(made, (statement) => { priced(statement, '9.50', 2); });
    return made;
  }, ['entries_changed']],
  ['a new entry', async () => {
    const made = await base();
    await billedAnew(made, (statement) => { statement.sections[1].entries.push(line('1.00', 'New')); });
    return made;
  }, ['entries_changed']],
  ['a missing entry', async () => {
    const made = await base();
    await billedAnew(made, (statement) => { statement.sections[1].entries = []; });
    return made;
  }, ['entries_changed']],
  ['another description', async () => {
    const made = await base();
    await billedAnew(made, (statement) => { statement.sections[0].entries[1].description = 'Coffee'; });
    return made;
  }, ['entries_changed']],
  ['another day', async () => {
    const made = await base();
    await billedAnew(made, (statement) => { statement.sections[0].entries[1].transaction_date = '2026-12-09'; });
    return made;
  }, ['entries_changed']],
  ['an entry under another card of the bill', async () => {
    const made = await base();
    await billedAnew(made, (statement) => {
      statement.sections[0].entries.push(...statement.sections[1].entries.splice(0));
    });
    return made;
  }, ['entries_changed']],
  ['other balances', async () => {
    const made = await base();
    await billedAnew(made, keep, (statement) => {
      for (const one of [statement, statement.sections[0]] as Body[]) {
        one.opening_balance = '5.00';
        one.closing_balance = (Number(one.closing_balance) + 5).toFixed(2);
      }
    });
    return made;
  }, ['totals_changed']],
  ['two entries alike at two new amounts', async () => {
    const made = await base({ entry: usd('340.00'), more: [usd('340.00')], settled: false });
    await reissue(made.statementId, (statement) => {
      priced(statement, '341.00', 0);
      priced(statement, '342.00', 2);
    });
    return made;
  }, ['entries_alike']],
  ['an older bill sent again', async () => {
    const made = await base();
    await activateByOwner(await billedAnew(made));
    await reissue(made.statementId, (statement) => { priced(statement, '3485.00'); });
    return made;
  }, ['stale_replay']],
  ['an unchanged entry whose message says something new', async () => {
    const made = await base();
    change(made.boughtTea, "account_identifier = 'x9999'");
    await billedAnew(made);
    return made;
  }, ['evidence_changed']],
  ['a payment whose message day is at the end of the period', async () => {
    const made = await base({
      entry: usd('3485.00', { transaction_date: '2027-01-04', posting_date: '2027-01-05' }),
      alert: ['100.00', { date: '2027-01-05' }], settled: false,
    });
    await billedAnew(made);
    return made;
  }, ['near_cutoff']],
  ['a pending correction', async () => {
    const made = await base();
    pendingCorrection(made.bought);
    await billedAnew(made);
    return made;
  }, ['correction_pending']],
  ['a hidden payment', async () => {
    const made = await base();
    change(made.bought, 'hidden = 1');
    await billedAnew(made);
    return made;
  }, ['hidden']],
  ['a marked duplicate', async () => {
    const made = await base();
    change(made.bought, `duplicate_of = '${made.boughtTea}'`);
    await billedAnew(made);
    return made;
  }, ['marked_duplicate']],
  ['a settlement that the owner took back', async () => {
    const made = await base();
    await ok(ADJUST, adjustArgs(entryOf(made.bought, 'unset_settlement', (await row(made.bought)).revision as number)));
    await billedAnew(made);
    return made;
  }, ['settlement_reversed']],
  ['a baht alert', async () => {
    const made = await base({ alert: ['3485.00', { currency: 'THB' }], settled: false });
    await billedAnew(made);
    return made;
  }, ['original_differs']],
  ['a payment under investigation', async () => {
    const made = await base();
    await ok(TOOL, {
      action: 'investigate', transaction_id: made.bought, expected_revision: (await row(made.bought)).revision as number,
      owner_confirmed: true, idempotency_key: randomUUID(), reason: 'r', evidence: 'e',
    });
    await billedAnew(made);
    return made;
  }, ['under_investigation']],
  ['a source that cannot be read', async () => {
    const made = await base();
    await billedAnew(made);
    state.lineDown = true;
    return made;
  }, ['refresh_failed']],
];

describe('the judgement in the review', () => {
  it('allows a bill that only bills a foreign purchase anew', async () => {
    const made = await base();
    const found = await billedAnew(made);
    expect(automatic(found)).toEqual({ allowed: true, blocked_by: [] });
    expect((found.items as Body[]).find((item) => item.link_id === made.links[0]).reasons).toEqual(['entry_changed']);
  });

  it('names several reasons', async () => {
    const made = await base();
    change(made.boughtTea, "account_identifier = 'x9999'");
    const found = await billedAnew(made, (statement) => { statement.sections[0].entries[1].transaction_date = '2026-12-09'; });
    expect(blockedBy(found)).toEqual(['entries_changed', 'evidence_changed']);
  });

  it.each(REASONS)('names %s', async (_name, make, codes) => {
    const { statementId } = await make();
    expect(automatic(await review(statementId))).toEqual({ allowed: false, blocked_by: codes });
  });

  it('is free again after a fetch that works', async () => {
    const made = await base();
    await billedAnew(made);
    state.lineDown = true;
    expect(blockedBy(await review(made.statementId))).toEqual(['refresh_failed']);
    state.lineDown = false;
    expect(blockedBy(await review(made.statementId))).toEqual([]);
  });

  it('names no overlap once it is confirmed', async () => {
    const made = await base();
    const second = await saved([[state.cardA, [line('7.00', 'Z')]]], { statement_date: '2027-01-04' });
    await billedAnew(made);
    const comparison = await ok(TOOL, { action: 'compare', statement_id: made.statementId });
    await ok(TOOL, {
      action: 'confirm_overlap', statement_id: made.statementId, comparison_token: comparison.comparison_token,
      overlap_ids: [second], reason: 'two bills', idempotency_key: randomUUID(),
    });
    expect(blockedBy(await review(made.statementId))).toEqual([]);
  });

  it('allows the same entries in another order on other pages', async () => {
    const made = await base();
    const found = await reissue(made.statementId, (statement) => {
      statement.sections[0].entries.reverse();
      statement.sections.reverse();
      statement.page_count = 2;
      statement.pages = [1, 2];
      statement.sections[0].entries[0].page = 2;
    });
    expect(blockedBy(found)).toEqual([]);
  });

  it('allows a foreign refund billed anew', async () => {
    const made = await ok('add_transactions', {
      transactions: [{
        account_id: state.bank, card_id: state.cardA, date: '2026-12-10', description: 'Refund', direction: 'in',
        amount: '20.00', currency: 'USD',
      }],
      idempotency_key: randomUUID(),
    }) as Body;
    const id = made.transactions[0].id as string;
    const statementId = await send(statementOf([[state.cardA, [
      line('697.00', 'Refund', { direction: 'credit', ...original('20.00') }),
    ]]]));
    await link(statementId, id, 0);
    const found = await reissue(statementId, (statement) => { priced(statement, '699.00'); });
    expect(blockedBy(found)).toEqual([]);
  });

  it('allows a changed foreign entry without a link', async () => {
    const statementId = await send(statementOf([[state.cardA, [usd('3485.00')]]]));
    const found = await reissue(statementId, (statement) => { priced(statement, '3495.00'); });
    expect(blockedBy(found)).toEqual([]);
  });

  it('allows one new amount for two entries alike, and names two of three rising', async () => {
    const two = await send(statementOf([[state.cardA, [usd('340.00'), usd('340.00')]]]));
    const same = await reissue(two, (statement) => { priced(statement, '341.00', 0); priced(statement, '341.00', 1); });
    expect(blockedBy(same)).toEqual([]);
    const three = await send(statementOf(
      [[state.cardA, [usd('170.00'), usd('170.00'), usd('175.00')]]], { statement_date: '2026-12-05', period_from: '2026-11-06', period_to: '2026-12-05' },
    ));
    const found = await reissue(three, (statement) => { priced(statement, '175.00', 1); });
    expect(blockedBy(found)).toEqual(['entries_alike']);
  });

  describe('a stale replay', () => {
    const replaced = async (): Promise<Base> => {
      const made = await base();
      await activateByOwner(await billedAnew(made));
      return made;
    };

    it('is also the older bill on other pages', async () => {
      const made = await replaced();
      const found = await reissue(made.statementId, (statement) => {
        priced(statement, '3485.00');
        statement.page_count = 2;
        statement.pages = [1, 2];
      });
      expect(blockedBy(found)).toEqual(['stale_replay']);
    });

    it.each<[string, (id: string, staged: Body) => Promise<void>]>([
      ['was discarded', async (id, staged) => {
        await ok(TOOL, {
          action: 'discard', statement_id: id, version_id: staged.staged.version_id, expected_revision: staged.current_revision,
          idempotency_key: randomUUID(),
        });
      }],
      ['was replaced while it was staged', async () => undefined],
    ])('is none for a bill that %s', async (_name, drop) => {
      const made = await base();
      const staged = await billedAnew(made, (statement) => { priced(statement, '3600.00'); });
      await drop(made.statementId, staged);
      await activateByOwner(await billedAnew(made));
      expect(blockedBy(await reissue(made.statementId, (statement) => { priced(statement, '3600.00'); }))).toEqual([]);
    });

    it('is a version below the one in force whose past is unknown', async () => {
      const made = await base();
      await billedAnew(made, (statement) => { priced(statement, '3600.00'); });
      await activateByOwner(await billedAnew(made));
      sql((db) => db.prepare('UPDATE ledger_statement_versions SET discarded = 0').run());
      expect(blockedBy(await reissue(made.statementId, (statement) => { priced(statement, '3600.00'); }))).toEqual(['stale_replay']);
    });
  });

  it('names a message that waits for a new read', async () => {
    const made = await base();
    await billedAnew(made);
    alert('3.00', { merchant: 'Read' });
    await fetched();
    alert('1.00', { merchant: 'Slow' });
    const real = state.regex.exec.bind(state.regex);
    vi.spyOn(state.regex, 'exec').mockImplementation((pattern, flags, subject) => (subject.includes('Slow') || subject.startsWith('stuck')
      ? Promise.reject(new RegexExecutionError('timeout', 'ledger', 'pay', 'slow')) : real(pattern, flags, subject)));
    await review(made.statementId);
    state.templates.upsert(BANK, { ...TEMPLATE, name: 'other' });
    for (let index = 0; index < 5; index += 1) say(`stuck ${index}`, Date.parse('2026-12-07T05:00:00Z'));
    alert('2.00', { merchant: 'Slower', date: '2026-12-12' });
    expect(blockedBy(await review(made.statementId))).toEqual(expect.arrayContaining(['unread_messages', 'failed_read', 'deferred_read']));
  });

  it('is the same on a second page and changes nothing', async () => {
    const made = await base();
    await billedAnew(made, (statement) => { statement.sections[0].entries[1].description = 'Coffee'; });
    const first = await ok(TOOL, { action: 'activate', statement_id: made.statementId, limit: 1 }) as Body;
    const before = everything();
    const second = await ok(TOOL, {
      action: 'activate', statement_id: made.statementId, limit: 1, cursor: first.next_cursor,
    }) as Body;
    expect(second.automatic).toEqual(first.automatic);
    expect(everything()).toEqual(before);
  });
});

const acceptArgs = (found: Body, more: Body = {}): Body => ({
  action: 'activate', statement_id: found.statement_id, confirm_token: found.confirm_token ?? 'none',
  expected_revision: found.current_revision, reason: 'The bank billed it again at another rate.', automatic: true,
  order_basis: 'printed', idempotency_key: randomUUID(), ...more,
});

const accept = (found: Body, more: Body = {}): Promise<Body> => ok(TOOL, acceptArgs(found, more)) as Promise<Body>;
const refusedAccept = (found: Body, more: Body = {}): Promise<Body> => refused(TOOL, acceptArgs(found, more)) as Promise<Body>;

describe('a closed bill and an automatic activation', () => {
  it('opens the bill with version_changed and the revision of the answer', async () => {
    const made = await base();
    const paid = await purchase('50.00', { account: 'x2222', currency: 'THB', merchant: 'Other' });
    await link(made.statementId, paid, 2);
    await closeBill(made.statementId);
    const answer = await accept(await billedAnew(made));
    expect(await stored(made.statementId)).toMatchObject({
      state: 'open', closed_at: null, revision: answer.revision, reopened: { reasons: ['version_changed'] },
    });
  });
});

const outcome = async (): Promise<string> => ((await ok('analyze_transactions', {})) as Body).total.outcome as string;
const historyOf = async (id: string): Promise<Body[]> => (await row(id)).adjustment_history as Body[];

/** What a payment says that a switch must not touch. */
const untouched = (shown: Body): Body =>
  ({ ...shown, base_amount: 0, settlement: null, revision: 0, adjustment_history: [], statement_links: [] });

describe('an automatic activation', () => {
  it.each(REASONS)('refuses %s, and leaves the owner the way it was', async (_name, make, codes) => {
    const { statementId } = await make();
    const found = await review(statementId);
    const before = everything();
    const error = await refusedAccept(found);
    const draft = codes.includes('draft');
    expect(error).toMatchObject({
      code: 'conflict', details: draft ? { reason: 'blocked' } : { reason: 'not_automatic', blocked_by: codes },
    });
    expect(everything()).toEqual(before);
    if (draft) return;
    await activateByOwner(await review(statementId));
    expect((await review(statementId).catch((failure: unknown) => String(failure)))).toContain('nothing_staged');
  });

  it('accepts a newer bill, settles the purchase and keeps everything else', async () => {
    const made = await base();
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    await ok('manage_categories', { action: 'add_tag', name: 'Trip' });
    await ok('classify_transactions', {
      answers: [{ transaction_id: made.bought, category: 'Food' }], tags: [{ add: ['Trip'], transaction_ids: [made.bought] }],
      comments: [{ transaction_id: made.bought, text: 'lunch' }],
    });
    const [before, total] = [await row(made.bought), await outcome()];
    const found = await billedAnew(made);
    state.asked.length = 0;
    await review(made.statementId);
    const oneFetch = [...state.asked];
    state.asked.length = 0;
    const answer = await accept(found);
    expect(state.asked).toEqual(oneFetch);
    expect(answer).toMatchObject({
      statement_id: made.statementId, previous_version_id: found.active.version_id, version_id: found.staged.version_id,
      kept: 2, moved: [], dropped: [], overlaps_confirmed: [], order_basis: 'printed',
    });
    const [settled, ...others] = answer.settled as Body[];
    expect(others).toEqual([]);
    expect(settled).toMatchObject({
      transaction_id: made.bought, old_link_id: made.links[0], link_revision: 1, old_base_amount: '3485.00',
      base_amount: '3495.00', rate: null, converted: false,
    });
    expect(settled.link_id).not.toBe(made.links[0]);
    const after = await row(made.bought);
    expect(after).toMatchObject({ base_amount: '3495.00', state: 'checked', category: 'Food', tags: ['Trip'], comment: 'lunch' });
    expect(untouched(after)).toEqual(untouched(before));
    expect(after.revision).toBe(before.revision + 1);
    expect(Number(await outcome()) - Number(total)).toBe(10);
  });

  it('keeps the values of the history, with the basis of the order on this entry only', async () => {
    const made = await base();
    await accept(await billedAnew(made), { order_basis: 'owner' });
    const history = await historyOf(made.bought);
    const last = history.at(-1)!;
    expect(last).toMatchObject({
      operation: 'set_settlement', actor: 'agent', order_basis: 'owner', reason: 'The bank billed it again at another rate.',
      old_values: { base_amount: '3485.00' }, new_values: { base_amount: '3495.00' },
    });
    expect(last.evidence).toBe(`Statement entry ${last.new_values.settled_entry as string}`);
    expect(last.old_values.settled_entry).not.toBe(last.new_values.settled_entry);
    for (const entry of history.slice(0, -1)) expect(entry).not.toHaveProperty('order_basis');
  });

  it('leaves a later change of the message visible', async () => {
    const made = await base();
    await accept(await billedAnew(made));
    change(made.bought, "account_identifier = 'x9999'");
    const items = (await compare(made.statementId)).items as Body[];
    const found = items.flatMap((item) => item.transactions as Body[]).find((one) => one.id === made.bought)!;
    expect(found.evidence_changed).toBe(true);
  });

  it('gives back the value without a settlement', async () => {
    const made = await base();
    await accept(await billedAnew(made));
    await ok(ADJUST, adjustArgs(entryOf(made.bought, 'unset_settlement', (await row(made.bought)).revision as number)));
    expect(await row(made.bought)).toMatchObject({ base_amount: null, settlement: null });
  });

  it('settles a payment that was not settled, one added from the bill and an adopted one', async () => {
    const first = await purchase();
    const second = await purchase('3485.00', { currency: 'THB', merchant: 'Baht' });
    const bill = statementOf([[state.cardA, [
      usd('3485.00'), usd('3485.00', { description: 'Baht' }), usd('3485.00', { description: 'Added' }),
    ]]]);
    const statementId = await send(bill);
    await link(statementId, first, 0);
    const linkId = await link(statementId, second, 1);
    await settleRow(second, linkId, { adopt_original: true, owner_confirmed: true });
    const { token, items } = await entriesOf(statementId);
    const added = await ok('add_transactions', {
      statement_id: statementId, comparison_token: token, entries: [{ entry_id: items[2].entry.entry_id }], idempotency_key: randomUUID(),
    }) as Body;
    const third = added.transactions[0].id as string;
    const answer = await accept(await reissue(statementId, (statement) => {
      for (const place of [0, 1, 2]) priced(statement, '3495.00', place);
    }));
    expect((answer.settled as Body[]).map((one) => one.transaction_id)).toEqual([first, second, third]);
    expect(answer.settled[1]).toMatchObject({
      amount: '100.00', currency: 'USD', old_base_amount: '3485.00', base_amount: '3495.00', rate: null, converted: false,
      settlement: { original: { amount: '3485.00', currency: 'THB' } },
    });
    for (const id of [first, second, third]) expect((await row(id)).base_amount).toBe('3495.00');
  });

  it('settles both entries alike at one new amount', async () => {
    const [first, second] = [await purchase(), await purchase()];
    const statementId = await send(statementOf([[state.cardA, [usd('340.00'), usd('340.00')]]]));
    await link(statementId, first, 0);
    await link(statementId, second, 1);
    const answer = await accept(await reissue(statementId, (statement) => {
      priced(statement, '341.00', 0);
      priced(statement, '341.00', 1);
    }));
    expect((answer.settled as Body[]).map((one) => one.base_amount)).toEqual(['341.00', '341.00']);
  });

  it('settles the linked ones of entries alike, also the one that was at the new amount', async () => {
    const [first, second] = [await purchase(), await purchase()];
    const statementId = await send(statementOf([[state.cardA, [usd('340.00'), usd('340.00'), usd('341.00')]]]));
    const links = [await link(statementId, first, 0), await link(statementId, second, 2)];
    await settleRow(first, links[0]);
    await settleRow(second, links[1]);
    const answer = await accept(await reissue(statementId, (statement) => {
      for (const place of [0, 1, 2]) priced(statement, '341.00', place);
    }));
    expect((answer.settled as Body[]).map((one) => one.transaction_id)).toEqual([first]);
    for (const id of [first, second]) expect((await row(id)).base_amount).toBe('341.00');
  });

  it('accepts one newer bill after another', async () => {
    const made = await base();
    await accept(await billedAnew(made));
    await accept(await reissue(made.statementId, (statement) => { priced(statement, '3500.00'); }));
    const operations = (await historyOf(made.bought)).map((entry) => [entry.operation, entry.new_values.base_amount]);
    expect(operations.slice(-2)).toEqual([['set_settlement', '3495.00'], ['set_settlement', '3500.00']]);
    const [linkNow] = (await row(made.bought)).statement_links as Body[];
    const { token } = await entriesOf(made.statementId);
    await ok(TOOL, {
      action: 'unlink', statement_id: made.statementId, comparison_token: token, link_id: linkNow.link_id,
      expected_revision: linkNow.revision, reason: 'no', idempotency_key: randomUUID(),
    });
    expect(await row(made.bought)).toMatchObject({ base_amount: null, settlement: null });
  });

  it('keeps a refund pair', async () => {
    const made = await base();
    const refund = await purchase('100.00', { merchant: 'Refund', date: '2026-12-20' });
    change(refund, "direction = 'in'");
    await ok(ADJUST, {
      adjustments: [{
        transaction_id: made.bought, expected_revision: (await row(made.bought)).revision, operation: 'pair_refund', refund_id: refund,
        refund_revision: (await row(refund)).revision, reason: 'r', evidence: 'e',
      }],
      idempotency_key: randomUUID(),
    });
    await accept(await billedAnew(made));
    expect((await row(made.bought)).refund_pair).toMatchObject({ transaction_id: refund });
    const first = (await ok('analyze_transactions', { filter: { date_from: '2026-12-01', date_to: '2026-12-15' } })) as Body;
    expect(first.total.outcome).toBe('3615.00');
  });

  it('settles a payment that shows the new amount already', async () => {
    const made = await base({ settled: false });
    change(made.bought, 'base_amount = 349500');
    const answer = await accept(await billedAnew(made));
    expect(answer.settled).toMatchObject([{ old_base_amount: '3495.00', base_amount: '3495.00' }]);
    expect((await historyOf(made.bought)).at(-1)).toMatchObject({
      operation: 'set_settlement', old_values: { base_amount: '3495.00' }, new_values: { base_amount: '3495.00' },
    });
  });

  it('refuses the key of another call', async () => {
    const made = await base();
    await activateByOwner(await billedAnew(made));
    const staged = await reissue(made.statementId, (statement) => { priced(statement, '3500.00'); });
    const owner = {
      action: 'activate', statement_id: made.statementId, confirm_token: staged.confirm_token,
      expected_revision: staged.current_revision, reason: 'r', idempotency_key: 'same',
    };
    await ok(TOOL, owner);
    const before = everything();
    // The same arguments but for the two of an automatic call.
    expect(await refused(TOOL, { ...owner, automatic: true, order_basis: 'printed' }))
      .toMatchObject({ details: { reason: 'idempotency_key_reused' } });
    expect(everything()).toEqual(before);
  });

  it('answers a repeated call with the stored answer and asks no source', async () => {
    const made = await base();
    const args = acceptArgs(await billedAnew(made));
    const answer = await ok(TOOL, args);
    await accept(await reissue(made.statementId, (statement) => { priced(statement, '3500.00'); }));
    const [before, total] = [everything(), state.asked.length];
    expect(await ok(TOOL, args)).toEqual(answer);
    expect(state.asked).toHaveLength(total);
    expect(everything()).toEqual(before);
  });

  it('judges again when a fetch of the confirming call fails', async () => {
    const made = await base();
    const found = await billedAnew(made);
    state.lineDown = true;
    expect(await refusedAccept(found)).toMatchObject({ details: { reason: 'not_automatic', blocked_by: ['refresh_failed'] } });
    state.lineDown = false;
    expect((await row(made.bought)).base_amount).toBe('3485.00');
    await accept(await review(made.statementId));
  });

  it('covers the investigations of the bill in its token, and no other', async () => {
    const made = await base();
    const elsewhere = await purchase('7.00', { merchant: 'Else' });
    const investigateRow = async (id: string): Promise<unknown> => ok(TOOL, {
      action: 'investigate', transaction_id: id, expected_revision: (await row(id)).revision as number,
      owner_confirmed: true, idempotency_key: randomUUID(), reason: 'r', evidence: 'e',
    });
    const found = await billedAnew(made);
    await investigateRow(elsewhere);
    expect((await review(made.statementId)).confirm_token).toBe(found.confirm_token);
    await investigateRow(made.boughtTea);
    expect(await refusedAccept(found)).toMatchObject({ details: { reason: 'stale_token' } });
  });

  it('refuses a token or a revision that no longer holds', async () => {
    const made = await base();
    const found = await billedAnew(made);
    expect(await refusedAccept(found, { expected_revision: found.current_revision - 1 }))
      .toMatchObject({ details: { current_revision: found.current_revision } });
    change(made.bought, 'revision = revision + 1');
    const before = everything();
    expect(await refusedAccept(found)).toMatchObject({ details: { reason: 'stale_token' } });
    expect(everything()).toEqual(before);
  });

  it('settles nothing for the same entries on other pages', async () => {
    const made = await base();
    const answer = await accept(await reissue(made.statementId, (statement) => {
      statement.sections.reverse();
      statement.page_count = 2;
      statement.pages = [1, 2];
    }));
    expect(answer.settled).toEqual([]);
    expect((await row(made.bought)).base_amount).toBe('3485.00');
  });

  it('changes no payment for a foreign entry without a link', async () => {
    const id = await purchase();
    const statementId = await send(statementOf([[state.cardA, [usd('3485.00')]]]));
    const before = await row(id);
    const answer = await accept(await reissue(statementId, (statement) => { priced(statement, '3495.00'); }));
    expect(answer).toMatchObject({ settled: [], kept: 0 });
    expect(await row(id)).toEqual(before);
  });

  it.each<[string, (made: Base) => Promise<void> | void]>([
    ['is hidden', (made) => change(made.boughtTea, 'hidden = 1')],
    ['is marked as a duplicate', (made) => change(made.boughtTea, `duplicate_of = '${made.bought}'`)],
    ['has a pending correction', (made) => pendingCorrection(made.boughtTea)],
  ])('keeps an unchanged link whose payment %s', async (_name, spoil) => {
    const made = await base();
    await spoil(made);
    const before = await row(made.boughtTea);
    const answer = await accept(await billedAnew(made));
    expect(answer.settled).toHaveLength(1);
    const after = await row(made.boughtTea);
    expect({ ...after, statement_links: [] }).toEqual({ ...before, statement_links: [] });
    expect(after.statement_links[0].link_id).not.toBe(made.links[1]);
  });

  it.each<[string, (made: Base) => Promise<unknown>]>([
    ['was discarded', async (made) => {
      const staged = await billedAnew(made, (statement) => { priced(statement, '3600.00'); });
      await ok(TOOL, {
        action: 'discard', statement_id: made.statementId, version_id: staged.staged.version_id,
        expected_revision: staged.current_revision, idempotency_key: randomUUID(),
      });
    }],
    ['was replaced while it was staged', (made) => billedAnew(made, (statement) => { priced(statement, '3600.00'); })],
  ])('accepts a bill that %s', async (_name, first) => {
    const made = await base();
    await first(made);
    await accept(await billedAnew(made));
    await accept(await reissue(made.statementId, (statement) => { priced(statement, '3600.00'); }));
    expect((await row(made.bought)).base_amount).toBe('3600.00');
  });
});

describe('a later bill', () => {
  /** A settled purchase of the first bill; the second bill is of the period after it. */
  const settledBase = async (): Promise<Base> => {
    const made = await base();
    state.now = Date.parse('2027-02-10T05:00:00Z');
    return made;
  };
  const second = (entries: Body[]): Promise<string> => send(statementOf([[state.cardA, entries]], {
    statement_date: '2027-02-05', period_from: '2027-01-06', period_to: '2027-02-05',
  }));
  const december = async (): Promise<unknown> =>
    ((await ok('analyze_transactions', { filter: { date_from: '2026-12-01', date_to: '2026-12-31' } })) as Body).total;

  it('that names a settled purchase changes nothing of its period, also with a confirmed reference', async () => {
    const made = await settledBase();
    const [before, total] = [await row(made.bought), await december()];
    const statementId = await second([line('3495.00', 'Starbucks', { ...original('100.00'), informational: true, posting_date: '2027-01-10' })]);
    await link(statementId, made.bought, 0);
    expect(await row(made.bought)).toEqual({ ...before, statement_links: expect.any(Array) });
    expect(await december()).toEqual(total);
    await accept(await billedAnew(made));
    expect((await row(made.bought)).base_amount).toBe('3495.00');
  });

  it('that posts an adjustment adds a payment of its own', async () => {
    const made = await settledBase();
    const statementId = await second([line('10.00', 'Adjustment', { transaction_date: '2027-01-10', posting_date: '2027-01-11' })]);
    const { token, items } = await entriesOf(statementId);
    const added = await ok('add_transactions', {
      statement_id: statementId, comparison_token: token, entries: [{ entry_id: items[0].entry.entry_id }], idempotency_key: randomUUID(),
    }) as Body;
    expect(added.transactions[0]).toMatchObject({ amount: '10.00', date: '2027-01-10' });
    expect((await row(made.bought)).base_amount).toBe('3485.00');
    await accept(await billedAnew(made));
    expect((await row(made.bought)).base_amount).toBe('3495.00');
  });
});

describe('another owner', () => {
  it('is answered as for an unknown statement, and no source is asked', async () => {
    const made = await base();
    const found = await billedAnew(made);
    const before = everything();
    asOwner('u-bob');
    state.asked.length = 0;
    await ok('manage_accounts', {
      action: 'add_source', provider: 'line', source_id: 'c-bob', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
    });
    const known = await refused(TOOL, { action: 'activate', statement_id: made.statementId });
    expect(known).toMatchObject({ code: 'not_found' });
    expect(await refusedAccept(found)).toMatchObject({ code: 'not_found' });
    expect(state.asked).toEqual([]);
    asOwner('u-alice');
    expect((await row(made.bought)).base_amount).toBe('3485.00');
    expect(everything().length).toBe(before.length);
  });
});
