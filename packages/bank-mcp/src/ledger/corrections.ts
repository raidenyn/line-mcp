import { invalidArgument } from './errors';
import type { MessageRead, TransactionFacts } from './facts';
import { parseText } from './validation';
import type { Valuation } from './valuation';

/** What the message of a checked transaction says, as a read of it is compared and proposed. */
export interface StatedFacts extends TransactionFacts {
  /**
   * The amount in the base currency that the message itself states. `null` without one, and for a
   * transaction in the base currency, whose own amount it is.
   */
  stated_base_amount: number | null;
}

/** The corrections of one transaction that decide what a read of its message does. */
export interface CorrectionHistory {
  pending: StatedFacts & { id: string } | null;
  /** The facts the owner rejected since the stored ones were last replaced. */
  rejected: StatedFacts[];
}

export const NO_CORRECTIONS: CorrectionHistory = { pending: null, rejected: [] };

/** What a read does: the decision that ends the pending proposal, and the facts to propose, each `null` without one. */
export interface CorrectionStep {
  ended: 'replaced' | 'withdrawn' | null;
  proposed: StatedFacts | null;
}

/** The stored facts. A stated base amount is one without a rate: a converted one always has its rate. */
export function storedFacts(values: TransactionFacts & Partial<Valuation>, base: string): StatedFacts {
  const { amount, currency, direction, date, occurred_at, account_identifier, merchant_code, base_amount: value, fx_rate: rate } = values;
  return {
    amount, currency, direction, date, occurred_at, account_identifier, merchant_code,
    stated_base_amount: currency === base || (rate ?? null) !== null ? null : value ?? null,
  };
}

/** The facts of a new read. */
export function readFactsOf({ facts, account }: MessageRead, base: string): StatedFacts {
  return { ...facts, stated_base_amount: facts.currency !== base && account.currency === base ? account.amount : null };
}

function sameFacts(a: StatedFacts, b: StatedFacts): boolean {
  return a.amount === b.amount && a.currency === b.currency && a.direction === b.direction && a.date === b.date
    && a.occurred_at === b.occurred_at && a.account_identifier === b.account_identifier && a.merchant_code === b.merchant_code
    && a.stated_base_amount === b.stated_base_amount;
}

/**
 * The one rule for a read of a checked transaction: the latest read counts.
 * `read` is `null` when no template reads the message. Facts that are the
 * stored ones, or that the owner rejected against them, are not proposed.
 */
export function correctionStep(
  stored: StatedFacts, read: StatedFacts | null, { pending, rejected }: CorrectionHistory,
): CorrectionStep {
  const wanted = read && ![stored, ...rejected].some((facts) => sameFacts(facts, read)) ? read : null;
  if (wanted && pending && sameFacts(wanted, pending)) return { ended: null, proposed: null };
  return { ended: pending && (wanted ? 'replaced' : 'withdrawn'), proposed: wanted };
}

/** What the owner decided about one proposed correction. */
export interface CorrectionDecision {
  correction_id: string;
  decision: 'accept' | 'reject';
}

/** How many proposals a call decided. */
export interface DecisionResult {
  accepted: number;
  rejected: number;
}

/** The result of decisions, each by whether it accepts. */
export function decisionResult(decisions: ReadonlyArray<{ accept: boolean }>): DecisionResult {
  const accepted = decisions.filter(({ accept }) => accept).length;
  return { accepted, rejected: decisions.length - accepted };
}

/** The JSON Schema of the `corrections` argument, for `tools/list`. The checks are in `parseDecisions`. */
export const CORRECTIONS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['correction_id', 'decision'],
    properties: {
      correction_id: { type: 'string', description: 'The id in the correction of a row of list_transactions, not the id of the row.' },
      decision: { type: 'string', enum: ['accept', 'reject'], description: 'accept stores new_values, reject keeps old_values.' },
    },
  },
};

/** Checks the `corrections` argument: at least one decision, and no proposal twice. */
export function parseDecisions(value: unknown): CorrectionDecision[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw invalidArgument('corrections', 'corrections must be a list of at least one decision');
  }
  const seen = new Set<string>();
  return value.map((entry: unknown, index) => {
    const field = `corrections[${index}]`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw invalidArgument(field, `${field} must be an object`);
    const input = entry as Record<string, unknown>;
    for (const name of Object.keys(input)) {
      if (!Object.hasOwn(CORRECTIONS_SCHEMA.items.properties, name)) {
        throw invalidArgument(`${field}.${name}`, `a decision has no field ${JSON.stringify(name)}`);
      }
    }
    const id = parseText(input.correction_id, `${field}.correction_id`);
    if (seen.has(id)) throw invalidArgument(`${field}.correction_id`, `${field} names a correction that an entry before it names`);
    seen.add(id);
    const { decision } = input;
    if (decision !== 'accept' && decision !== 'reject') {
      throw invalidArgument(`${field}.decision`, `${field}.decision must be "accept" or "reject"`);
    }
    return { correction_id: id, decision };
  });
}
