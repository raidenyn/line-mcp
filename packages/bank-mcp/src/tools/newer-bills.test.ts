import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { RegexExecutionError } from '../regex-executor';
import {
  BANK, TEMPLATE, TOOL, accounts, alert, fetched, line, ok, saved, say, sql, start, stop, startRegex, stopRegex, state,
} from './statement-test-support';
import {
  ADJUST, adjustArgs, change, entryOf, everything, link, original, pendingCorrection, purchase, row,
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
