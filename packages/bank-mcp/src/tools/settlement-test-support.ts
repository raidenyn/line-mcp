/** What the tests of settlements and adoptions through the tools share. */
/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unnecessary-type-assertion -- tool answers, read as in the tests */
import { randomUUID } from 'crypto';

import { type Args, BANK, TOOL, alert, compare, fetched, line, ofA, ok, sql, state } from './statement-test-support';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Body = Record<string, any>;

export const ADJUST = 'adjust_transactions';
export const original = (amount: string, currency = 'USD'): Body => ({ original_amount: amount, original_currency: currency });
export const abroad = (): Body => line('3495.00', 'Starbucks', original('100.00'));

export const row = async (id: string): Promise<Body> =>
  ((await ok('list_transactions', { transaction_ids: [id], include_adjustment_history: true })).transactions as Body[])[0];

export const fetchedIds = async (): Promise<string[]> => (await fetched()).map((one) => one.id as string);

/** A purchase of an alert, 100.00 USD unless said otherwise; its id. */
export async function purchase(amount = '100.00', more: Parameters<typeof alert>[1] = {}): Promise<string> {
  const before = await fetchedIds();
  alert(amount, { currency: 'USD', ...more });
  return (await fetchedIds()).find((id) => !before.includes(id))!;
}

export const entriesOf = async (statementId: string): Promise<{ token: string; items: Body[] }> => {
  const answer = await compare(statementId) as Body;
  return { token: answer.comparison_token as string, items: (answer.items as Body[]).filter((item) => item.entry !== null) };
};

/** Links the entry of a place to a transaction with the owner's yes; the id of the link. */
export async function link(statementId: string, transaction: string, place = 0): Promise<string> {
  const { token, items } = await entriesOf(statementId);
  const answer = await ok(TOOL, {
    action: 'link', statement_id: statementId, comparison_token: token, idempotency_key: randomUUID(),
    links: [{ entry_id: items[place].entry.entry_id as string, transaction_id: transaction, owner_confirmed: true, reason: 'mine' }],
  }) as Body;
  return answer.linked[0].link_id as string;
}

export interface Linked { id: string; linkId: string; statementId: string }

/** A purchase linked to the one entry of a statement. */
export async function linked(entry: Body = abroad(), transaction?: string): Promise<Linked> {
  const id = transaction ?? await purchase();
  const statementId = await ofA(entry);
  return { id, statementId, linkId: await link(statementId, id) };
}

export const entryOf = (id: string, operation: string, revision: number, more: Args = {}): Body =>
  ({ transaction_id: id, expected_revision: revision, operation, reason: 'r', evidence: 'e', ...more });

export const adjustArgs = (...adjustments: Body[]): Args => ({ adjustments, idempotency_key: randomUUID() });

export const lists = (error: Body): string[] => Object.keys(error.details as Body);

export const change = (id: string, set: string): void => {
  sql((db) => db.prepare(`UPDATE ledger_transactions SET ${set} WHERE id = ?`).run(id));
};

export const everything = (): unknown[] => sql((db) => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ledger%' ORDER BY name")
  .pluck().all() as string[]).filter((name) => name !== 'ledger_idempotency').map((name) => db.prepare(`SELECT * FROM ${name}`).all()));

export const pendingCorrection = (id: string): void => {
  sql((db) => db.prepare(`
    INSERT INTO ledger_corrections (id, owner, transaction_id, proposed_at, amount, currency, direction, date, account_identifier, merchant_code)
    SELECT 'p-' || id, owner, id, 1, amount, currency, direction, date, account_identifier, merchant_code FROM ledger_transactions WHERE id = ?
  `).run(id));
};

/** Deletes a statement; the answer of the first call. */
export async function removeStatement(statementId: string): Promise<Body> {
  const plan = await ok(TOOL, { action: 'delete', statement_id: statementId }) as Body;
  await ok(TOOL, {
    action: 'delete', statement_id: statementId, confirm_token: plan.confirm_token, expected_revision: plan.current_revision,
    idempotency_key: randomUUID(),
  });
  return plan;
}

/** Stages a corrected bill of card A over a statement and reviews it. */
export async function corrected(statementId: string, ...entries: Body[]): Promise<Body> {
  const total = entries.reduce((sum, entry) => sum + Number(entry.billed_amount), 0).toFixed(2);
  const statement = {
    account_id: state.bank, statement_date: '2027-01-05', currency: 'THB', period_from: '2026-12-06', period_to: '2027-01-05',
    period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: total,
    sections: [{ card_id: state.cardA, opening_balance: '0.00', closing_balance: total, entries }],
  };
  const preview = await ok(TOOL, { action: 'preview', statement, statement_id: statementId }) as Body;
  await ok(TOOL, {
    action: 'stage', statement, statement_id: statementId, expected_revision: preview.current_revision,
    validation_token: preview.replacement.validation_token, idempotency_key: randomUUID(),
  });
  return ok(TOOL, { action: 'activate', statement_id: statementId }) as Promise<Body>;
}

export const linkItem = (found: Body): Body => (found.items as Body[]).find((item) => item.link_id !== undefined)!;

/** Puts the version of a review in force, moving the link to the first candidate, or dropping it. */
export async function activate(found: Body, drop = false): Promise<Body> {
  const item = linkItem(found);
  const link_id = item.link_id as string;
  const decision = drop ? { link_id, drop: true } : { link_id, entry_id: (item.candidates as Body[])[0].entry_id as string };
  return ok(TOOL, {
    action: 'activate', statement_id: found.statement_id, confirm_token: found.confirm_token, expected_revision: found.current_revision,
    reason: 'The bank sent a corrected bill.', decisions: [decision], idempotency_key: randomUUID(),
  }) as Promise<Body>;
}

export const lastEntry = async (id: string): Promise<Body> => ((await row(id)).adjustment_history as Body[]).at(-1)!;

/** Saves a template over the one of the chat, so that open messages are read again. */
export async function retemplate(pattern: string): Promise<void> {
  const change = { chatMid: BANK, action: 'upsert', template: { name: 'pay', amount_sign: 'debit', pattern } };
  const { confirm_token } = await ok('manage_templates', change);
  await ok('manage_templates', { ...change, confirm_token });
}

/** Reads the second half of `changing` in place of the first. */
export const SECOND = '<\\S+> PAY \\S+ (?<original_currency>\\S+) at .+? on \\S+ shop (?<merchant>\\S+) acct (?<account>\\S+) '
  + 'day (?<date>[0-9-]+) now (?<original_amount>\\S+)';

export interface Later { first?: string; shop?: string; account?: string; day?: string; amount?: string }

/** An alert of x1111, or of `first`, 120.00 THB at Starbucks on 10 December, with what a later template reads out of it. */
export function changing(later: Later = {}, sentAt?: number): void {
  const { first, shop = 'Starbucks', account = 'x1111', day = '2026-12-10', amount = '120.00' } = later;
  alert('120.00', { account: first, after: ` shop ${shop} acct ${account} day ${day} now ${amount}`, sentAt });
}

/** Sends one adjustment of a transaction at its present revision; its element of `adjusted`. */
export async function adjust(id: string, operation: string, more: Args = {}): Promise<Body> {
  const { revision } = await row(id);
  const answer = await ok(ADJUST, adjustArgs(entryOf(id, operation, revision as number, more)));
  return (answer.adjusted as Body[])[0];
}

/** Lays `correction` over a transaction at its present revision; its element of `adjusted`. */
export const correct = (id: string, correction: Args): Promise<Body> => adjust(id, 'correct', { correction });

export const WHY = { reason: 'The bill says another amount.', evidence: 'Statement of January.' };

/** The arguments of `investigate` of the first entry of the comparison with this row, as the agent sends them. */
export const investigateArgs = async (statementId: string, transaction: string, more: Args = {}): Promise<Args> => {
  const { token, items } = await entriesOf(statementId);
  return {
    action: 'investigate', statement_id: statementId, comparison_token: token, entry_id: items[0].entry.entry_id as string,
    transaction_id: transaction, expected_revision: (await row(transaction)).revision as number, idempotency_key: randomUUID(), ...WHY, ...more,
  };
};

export const investigate = async (statementId: string, transaction: string, more: Args = {}): Promise<Body> =>
  ok(TOOL, await investigateArgs(statementId, transaction, more)) as Promise<Body>;

/** The arguments of `resolve` of an investigation of a row or an answer. */
export const resolveArgs = (investigation: Body, outcome: string, more: Args = {}): Args => ({
  action: 'resolve', investigation_id: investigation.investigation_id as string, expected_revision: investigation.revision as number, outcome,
  idempotency_key: randomUUID(), reason: 'Settled with the owner.', evidence: 'The owner said so.', ...more,
});

/** Resolves the investigation that the row shows. */
export const resolve = async (id: string, outcome: string, more: Args = {}): Promise<Body> =>
  ok(TOOL, resolveArgs((await row(id)).investigation as Body, outcome, more)) as Promise<Body>;

/** The arguments of a `close` with the token and revision of the comparison of now. */
export async function closingArgs(statementId: string, more: Args = {}): Promise<Args> {
  const { comparison_token, statement } = await compare(statementId) as Body;
  return {
    action: 'close', statement_id: statementId, comparison_token, expected_revision: statement.revision,
    idempotency_key: randomUUID(), ...more,
  };
}

export const closeBill = async (statementId: string): Promise<Body> => await ok(TOOL, await closingArgs(statementId)) as Body;

export interface Bill { id: string; linkId: string; statementId: string }

/** A closed bill of card A with one entry, linked to one alert. */
export async function closedBill(): Promise<Bill> {
  const id = await purchase('50.00', { currency: 'THB' });
  const statementId = await ofA(line('50.00'));
  const linkId = await link(statementId, id);
  await closeBill(statementId);
  return { id, linkId, statementId };
}

/** `state`, `closed_at` and `revision` of a statement as `list` shows them. */
export async function statementOf(statementId: string): Promise<Body> {
  const { statements } = await ok(TOOL, { action: 'list' }) as Body;
  return (statements as Body[]).find((one) => one.statement_id === statementId)!;
}
