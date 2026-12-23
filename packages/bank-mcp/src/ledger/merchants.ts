import type { LedgerTransaction } from './ledger-store';
import { labelKey } from './validation';

/** A merchant as the tools show it. It is named by its name, never by an id. */
export interface LedgerMerchant {
  name: string;
  /** What recognises its merchant codes, in the order and spelling of the owner. */
  patterns: string[];
  /** The names of its possible categories, in the order of the owner. */
  categories: string[];
  revision: number;
  created_at: number;
  updated_at: number;
}

export interface MerchantRow {
  /** What `merchant_id` of a transaction holds, and the order in which the owner added them. */
  id: number;
  name: string;
  revision: number;
  created_at: number;
  updated_at: number;
}

export interface MerchantInput {
  name: string;
  patterns: readonly string[];
  categories: readonly string[];
}

/** What a merchant write did to the open transactions; the three states add up to `changed`. */
export interface Reclassified {
  changed: number;
  auto: number;
  suggested: number;
  unidentified: number;
}

export const MERCHANT_ROWS = `
  SELECT id, name, revision, created_at, updated_at
  FROM ledger_merchants`;

/** A label with the id that stands for it in the store. */
export interface LabelRef {
  id: number;
  name: string;
}

export interface MerchantRule extends LabelRef {
  patterns: readonly string[];
  categories: readonly LabelRef[];
}

/** The classification a merchant code gives to an open transaction. */
export interface Classification {
  state: Exclude<LedgerTransaction['state'], 'checked'>;
  merchant: LabelRef | null;
  category: LabelRef | null;
  /** The categories to choose from, only in the state `suggested`. */
  suggested: readonly LabelRef[];
}

const UNIDENTIFIED: Classification = { state: 'unidentified', merchant: null, category: null, suggested: [] };

/**
 * A pattern or merchant code as they are compared: like a name, and with one blank for each run of white space.
 * The Greek sigma has one form here: its lower case depends on what follows, and a `*` hides that.
 */
export function codeKey(text: string): string {
  return labelKey(text.replace(/\s+/g, ' ')).replace(/ς/g, 'σ');
}

/** Whether the parts of a pattern, cut at each `*`, stand in the code in their order and from end to end. */
function matches(parts: readonly string[], code: string): boolean {
  const [first] = parts;
  if (parts.length === 1) return code === first;
  const last = parts[parts.length - 1];
  if (!code.startsWith(first)) return false;
  let from = first.length;
  // The first place of each part leaves the most room for the rest, so nothing is tried twice.
  for (const part of parts.slice(1, -1)) {
    const at = code.indexOf(part, from);
    if (at < 0) return false;
    from = at + part.length;
  }
  return code.length - last.length >= from && code.endsWith(last);
}

/**
 * The merchants of one owner as the one rule that classifies open transactions:
 * a code that one merchant matches takes its only category or gets its
 * categories as suggestions; any other code, and none, leaves it unidentified.
 */
export class MerchantRules {
  private readonly compiled: ReadonlyArray<{ merchant: MerchantRule; patterns: string[][] }>;
  private readonly known = new Map<string, Classification>();

  constructor(readonly merchants: readonly MerchantRule[]) {
    this.compiled = merchants.map((merchant) => ({
      merchant, patterns: merchant.patterns.map((pattern) => codeKey(pattern).split('*')),
    }));
  }

  classify(merchantCode: string | null): Classification {
    if (merchantCode === null) return UNIDENTIFIED;
    const code = codeKey(merchantCode);
    let classification = this.known.get(code);
    if (!classification) {
      classification = this.evaluate(code);
      this.known.set(code, classification);
    }
    return classification;
  }

  private evaluate(code: string): Classification {
    const found = this.compiled.filter(({ patterns }) => patterns.some((parts) => matches(parts, code)));
    if (found.length !== 1) return UNIDENTIFIED;
    const [{ merchant: { id, name, categories } }] = found;
    const merchant = { id, name };
    return categories.length === 1
      ? { state: 'auto', merchant, category: categories[0], suggested: [] }
      : { state: 'suggested', merchant, category: null, suggested: categories };
  }
}
