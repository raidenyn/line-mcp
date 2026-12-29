/** A bill with one resolved entry and a payment that is not on it, for the tests of deferrals. */
import { randomUUID } from 'crypto';
import { TOOL, alert, compare, line, ofA, ok, refused, type Args } from './statement-test-support';
import { link, purchase, type Body } from './settlement-test-support';

/** A purchase in the currency of the bill, linked to the one entry of a bill of card A. */
export async function resolvedBill(amount = '50.00'): Promise<{ statementId: string; id: string }> {
  const id = await purchase(amount, { currency: 'THB' });
  const statementId = await ofA(line(amount));
  await link(statementId, id);
  return { statementId, id };
}

/** An alert that no entry of the bill names; the id of its transaction. */
export async function leftOver(statementId: string, amount = '11.00', more: Parameters<typeof alert>[1] = {}): Promise<string> {
  const before = new Set(await idsOf(statementId));
  alert(amount, { merchant: 'Tops', ...more });
  return (await idsOf(statementId)).find((id) => !before.has(id))!;
}

/** The items of a comparison. */
export const itemsOf = async (statementId: string): Promise<Body[]> => (await compare(statementId)).items as Body[];

const rowsOf = (items: readonly Body[]): Body[] => items.flatMap((item) => item.transactions as Body[]);

const idsOf = async (statementId: string): Promise<string[]> => rowsOf(await itemsOf(statementId)).map((row) => String(row.id));

/** The item of a transaction that no entry names, `undefined` when the comparison has none. */
export const itemOf = async (statementId: string, id: string): Promise<Body | undefined> =>
  (await itemsOf(statementId)).find((item) => item.entry === null && rowsOf([item])[0].id === id);

/** The arguments of a `defer` or `undefer`, with the token and the revisions of now. */
export async function deferringArgs(statementId: string, ids: readonly string[], more: Args = {}): Promise<Args> {
  const { comparison_token, items } = await compare(statementId);
  const listed = rowsOf(items as Body[]);
  const revisionOf = (id: string): number => Number(listed.find((row) => row.id === id)?.revision ?? 1);
  return {
    action: 'defer', statement_id: statementId, comparison_token, to: 'next_bill',
    transactions: ids.map((id) => ({ transaction_id: id, expected_revision: revisionOf(id) })),
    reason: 'It is on the next bill.', idempotency_key: randomUUID(), ...more,
  };
}

export const defer = async (statementId: string, ids: readonly string[], more: Args = {}): Promise<Body> =>
  ok(TOOL, await deferringArgs(statementId, ids, more));

/** The same arguments without `to`. */
export async function undeferringArgs(statementId: string, ids: readonly string[]): Promise<Args> {
  const args = await deferringArgs(statementId, ids, { action: 'undefer' });
  return Object.fromEntries(Object.entries(args).filter(([name]) => name !== 'to'));
}

export const undefer = async (statementId: string, ids: readonly string[]): Promise<Body> =>
  ok(TOOL, await undeferringArgs(statementId, ids));

export const refusedDeferral = async (args: Args): Promise<Body> => refused(TOOL, args);
