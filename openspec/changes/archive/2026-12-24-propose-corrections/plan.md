Planning: detailed

# Proposed Corrections Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes, before the commit of the task. The planning files are committed before 1.1.

**Goal:** When a read gives a checked transaction other facts, the transaction stays as it is and the owner sees the new facts as a pending correction wherever they can ask about it.

**Architecture:** `ledger/corrections.ts` holds the one rule from stored facts, a new read and the corrections in force to propose, replace, withdraw or keep. `LedgerStore.correctionOf` applies it for the refresh, which writes `ledger_corrections`, and for `checkWrite`, which only shows it. The list, the status and the review filter read the pending row.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (table, compare, rule, shapes), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- No statement of this change writes `ledger_transactions` for a checked transaction.
- `correctionStep` is the only place that decides what a read does to a proposal; the refresh and the effect both go through `LedgerStore.correctionOf`.
- `HAS_CORRECTION` in `filter-sql.ts` is the only SQL condition for a pending proposal in counts and filters.
- Step 12 is appended; no earlier schema step changes.
- No code sets the decisions `accepted` or `rejected`; tests set them in the database.
- Another owner's rows are never read for an effect, a count or a list.
- No SQL statement of the ledger holds the word `categories` alone (`packages/server/src/legacy-categories.test.ts`).
- `get_transactions` and `summarize_transactions` stay out of every guide and tool description.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task.

## Review Focus

Cases the spec implies that a happy-path implementation gets wrong. Each has a test in 1.1:

1. The missing rate of a checked transaction arrives, so it has a base amount that the message never stated: nothing is proposed ("proposes nothing when only the missing rate of a transaction arrived").
2. A template fails to run on the changed message: this is no reading, so the proposal stays ("keeps it while the template fails to run, and follows the read that succeeds later").
3. The message goes back to facts the owner rejected while other facts are pending: the pending proposal must go too ("does not propose rejected facts again, and withdraws another proposal for them").
4. The hint of the template differs from the stored mark when an amount is proposed: the logged values keep the stored mark ("proposes no reversal mark alone, …").
5. A refresh between the effect and its confirmation proposes something: the old effect is not confirmed ("refuses the confirmation after a new proposal or a decision").

## Dependencies and intermediate states

1.1 → 2.1 → 2.2. The code and tests below ran in a throwaway prototype on `6d720e8`, the base of this branch, and the diffs come from it. With all of it, lint, build and the tests of `packages/bank-mcp`, `packages/server`, `tests/architecture`, `tests/release` and `tests/smoke` passed.

- After 1.1 the behaviour is complete and only the tool descriptions explain it; 2.1 adds the guides. Each state can be merged.

The task names three tests that can fail on a busy machine: two in `tests/smoke/process-harness.test.ts`, and "refuses a cursor of another list, filter or order" in `list-transactions.test.ts`. Run such a file alone before looking for a cause in the change, and do not weaken it. While planning, the existing test "shows what a deleted first match changes" in `tools/manage-templates.test.ts` failed once in the prototype with three suites running side by side (`changed_transactions.items` was empty). It passed in every other run, alone and with its suite. The cause is not established; a regex time limit of 10 ms did not reproduce it. Treat it the same way, and report it when it happens again.

The diffs show one line of context, those of documents none (`git apply --unidiff-zero`). A hunk that no longer fits is applied by its meaning.

**Existing assertions that change.** These state the rule this task replaces, named under "Starting points" of the task:

- `ledger/refresh.test.ts`, "never replaces the facts of a checked transaction" and "never changes a checked transaction": the facts are still asserted unchanged; the change log now has one `correction_proposed` entry instead of none.
- `ledger/template-check.test.ts`, "leaves out a checked transaction" becomes "gives other facts of a checked transaction as a proposal, unless they are pending or rejected".

These only gain the new field, table or step: the step lists and counts in `ledger/ledger-store.test.ts`; `kind` in one effect of `template-check.test.ts`; `proposed_corrections: 0` in `ledger-store`, `refresh`, `refresher` and `ledger-tools` tests and in the smoke test; `correction: null` in `list-transactions.test.ts`; the table in `contracts.test.ts`.

---

## Task 1.1: Proposed corrections

**Files:**
- Create: `packages/bank-mcp/src/ledger/corrections.ts`
- Modify: `schema.ts`, `ledger-store.ts`, `filter-sql.ts`, `filter.ts` and `template-check.ts` in `packages/bank-mcp/src/ledger/`; `logged-values.ts`, `list-transactions.ts`, `ledger-status.ts`, `manage-templates.ts` and `classify-transactions.ts` (its description) in `packages/bank-mcp/src/tools/`
- Test: new `ledger/corrections.test.ts` and `tools/corrections.test.ts`; `contracts.test.ts`, `ledger/ledger-store.test.ts`, `ledger/refresh.test.ts`, `ledger/refresher.test.ts`, `ledger/template-check.test.ts`, `tools/ledger-tools.test.ts`, `tools/list-transactions.test.ts`, `tools/manage-templates.test.ts`, `tests/smoke/mock-line-smoke.test.ts`

**Interfaces**

- Consumes: `MessageRead`, `TransactionFacts` (`facts.ts`); `Valuation`, `valueOf` (`valuation.ts`); `LedgerStore.storedRate`, `logChange`, `writeOutcome`; `queryHash`-based token of `snapshotWrite`.
- Produces:
  - `StatedFacts extends TransactionFacts { stated_base_amount: number | null }`, `CorrectionHistory { pending, rejected }`, `NO_CORRECTIONS`, `CorrectionStep { ended, proposed }`
  - `storedFacts(values, base): StatedFacts`, `readFactsOf(read, base): StatedFacts`, `correctionStep(stored, read | null, history): CorrectionStep`
  - `LedgerStore.correctionOf(owner, before, read | null, base, corrections)`; `CheckedRecord.transaction.corrections`; `LedgerTransaction.correction: ProposedCorrection | null`; `TransactionCounts.proposed_corrections`
  - `TemplateEffect.changed[].kind: 'revised' | 'correction_proposed'`
  - `toFactValues(values, base)` in `tools/logged-values.ts`

- [ ] **Step 1: Write the failing tests**

`packages/bank-mcp/src/ledger/corrections.test.ts`:

````ts
import { describe, expect, it } from 'vitest';
import { NO_CORRECTIONS, correctionStep, readFactsOf, storedFacts, type StatedFacts } from './corrections';
import type { TransactionFacts } from './facts';

const STORED: StatedFacts = {
  amount: 1000, currency: 'USD', direction: 'out', date: '2026-06-01', occurred_at: 5, account_identifier: 'x1', merchant_code: 'cafe',
  stated_base_amount: 35_200,
};
const other = (amount: number): StatedFacts => ({ ...STORED, amount });
const pending = (facts: StatedFacts): StatedFacts & { id: string } => ({ ...facts, id: 'k1' });

describe('correctionStep', () => {
  it('proposes a read that differs in any fact, the stated base amount included', () => {
    const changes: Array<Partial<StatedFacts>> = [
      { amount: 1001 }, { currency: 'EUR' }, { direction: 'in' }, { date: '2026-06-02' }, { occurred_at: null }, { account_identifier: null },
      { merchant_code: 'bar' }, { stated_base_amount: 35_300 }, { stated_base_amount: null },
    ];
    for (const change of changes) {
      const read = { ...STORED, ...change };
      expect(correctionStep(STORED, read, NO_CORRECTIONS), JSON.stringify(change)).toEqual({ ended: null, proposed: read });
    }
    expect(correctionStep(STORED, { ...STORED }, NO_CORRECTIONS)).toEqual({ ended: null, proposed: null });
  });

  it.each<[string, StatedFacts | null, StatedFacts[], ReturnType<typeof correctionStep>]>([
    ['keeps it for the same facts', other(2), [], { ended: null, proposed: null }],
    ['replaces it for other facts', other(3), [], { ended: 'replaced', proposed: other(3) }],
    ['withdraws it for the stored facts', STORED, [], { ended: 'withdrawn', proposed: null }],
    ['withdraws it for rejected facts', other(3), [other(4), other(3)], { ended: 'withdrawn', proposed: null }],
    ['withdraws it when no template reads the message', null, [], { ended: 'withdrawn', proposed: null }],
  ])('with a pending proposal: %s', (_name, read, rejected, step) => {
    expect(correctionStep(STORED, read, { pending: pending(other(2)), rejected })).toEqual(step);
  });

  it('proposes nothing without a reading and nothing that was rejected', () => {
    expect(correctionStep(STORED, null, NO_CORRECTIONS)).toEqual({ ended: null, proposed: null });
    expect(correctionStep(STORED, other(2), { pending: null, rejected: [other(2)] })).toEqual({ ended: null, proposed: null });
  });
});

describe('the compared facts', () => {
  const facts: TransactionFacts = {
    amount: 1000, currency: 'USD', direction: 'out', date: '2026-06-01', occurred_at: 5, account_identifier: 'x1', merchant_code: 'cafe',
  };
  const account = { amount: 35_200, currency: 'THB', balance: '1' };

  it('takes a stated base amount from a stored value without a rate only', () => {
    const stated = (base_amount: number | null, fx_rate: number | null): number | null =>
      storedFacts({ ...facts, base_amount, fx_rate }, 'THB').stated_base_amount;
    expect([stated(35_200, null), stated(35_200, 35.2), stated(null, null)]).toEqual([35_200, null, null]);
    expect(storedFacts({ ...facts, base_amount: 1000, fx_rate: null }, 'USD').stated_base_amount).toBeNull();
  });

  it('takes it from a read in the base currency only, and never for a transaction in it', () => {
    const read = (change: object, base = 'THB'): number | null =>
      readFactsOf({ facts, account: { ...account, ...change }, reversal: false }, base).stated_base_amount;
    expect([read({}), read({ currency: 'EUR' }), read({ currency: null }), read({ amount: null })]).toEqual([35_200, null, null, null]);
    expect(read({ currency: 'USD' }, 'USD')).toBeNull();
  });
});
````

`packages/bank-mcp/src/tools/corrections.test.ts`:

````ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Database } from 'better-sqlite3';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { registerBankTools } from './index';
import { LedgerRefresher } from '../ledger/refresh';
import { LedgerStore } from '../ledger/ledger-store';
import type { SourceMessage } from '../ledger/source-port';
import { PresetStore } from '../preset-store';
import { RegexExecutor } from '../regex-executor';
import { TemplateStore, type NamedTemplate } from '../template-store';

type Args = Record<string, unknown>;
interface Correction { id: string; at: number; old_values: Args; new_values: Args }
interface Row extends Args {
  id: string;
  merchant_code: string;
  correction: Correction | null;
}
interface Body extends Args {
  transactions: Row[];
  ack_token?: string;
  sources: Array<{ source_id: string; transactions: Record<string, number> }>;
}

// Friday 2026-06-05, 23:00 in Bangkok.
const NOW = Date.parse('2026-06-05T16:00:00Z');
const DAY_MS = 86_400_000;
const ALICE = 'u-alice';
const BOB = 'u-bob';
const BANK = 'c-bank';
const CARD = 'c-card';
const REVIEW = { needs_review: true };
const PAY: NamedTemplate = {
  name: 'pay',
  pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) (?<date>\\S+) (?<merchant>\\S+)(?: AS (?<amount>\\S+) (?<currency>\\S+))?(?: NOT \\S+)?',
  type: 'purchase',
  amount_sign: 'debit',
};

let root: string;
let now: number;
let owner: string;
let messages: Record<string, SourceMessage[]>;
let store: LedgerStore;
let templates: TemplateStore;
let regex: RegexExecutor;
let server: McpServer;
let client: Client;

const database = (): Database => (store as unknown as { db: Database }).db;

async function call(tool: string, args: Args = {}): Promise<Body> {
  const result = await client.callTool({ name: tool, arguments: args });
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
  return result.structuredContent as Body;
}
const list = (args: Args = {}): Promise<Body> => call('list_transactions', args);
const shops = async (filter: Args): Promise<string[]> => (await list({ filter })).transactions.map((row) => row.merchant_code);
const row = async (shop: string): Promise<Row> => (await list()).transactions.find((found) => found.merchant_code === shop)!;
const answer = async (...found: string[]): Promise<Body> => call('classify_transactions', {
  answers: (await list()).transactions.filter((entry) => found.includes(entry.merchant_code))
    .map(({ id }) => ({ transaction_id: id, category: 'Food' })),
});
/** Everything about a transaction that no proposal may move. */
const stored = (): unknown[] => database().prepare('SELECT * FROM ledger_transactions ORDER BY owner, seq').all();
const figures = async (): Promise<unknown> => {
  const { summary, unvalued } = await list({ include_summary: true });
  return { summary, unvalued };
};

function pay(chat: string, text: string, imported = false): void {
  const held = (messages[chat] ??= []);
  held.push({ id: `${chat}-${held.length}`, createdAtMs: NOW - 60_000 + held.length, text: `PAY ${text}`, imported });
}
function rewrite(from: string, to: string): void {
  for (const held of Object.values(messages)) for (const message of held) message.text = message.text.replace(from, to);
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'corrections-'));
  now = NOW;
  owner = ALICE;
  messages = {};
  store = new LedgerStore(':memory:', { now: () => now });
  // These tests do not test the time limit, so load must not reach it.
  regex = new RegexExecutor({ timeoutMs: 1000 });
  templates = new TemplateStore(join(root, 'templates'));
  const context = {
    get principal(): Principal { return { subject: owner, scopes: [] }; },
    request: {},
  } as unknown as RequestContext<Principal>;
  server = new McpServer({ name: 'test', version: '0.0.0' });
  registerBankTools(server, context, {
    createMessageReader: async () => ({ getMessages: async () => [], getMessagesInRange: async () => [] }),
    refresher: new LedgerRefresher({
      store,
      openPort: () => ({
        catchUp: async () => ({ ok: true, messages: [], caughtUpAt: now }),
        fetchRange: async () => ({ ok: true, messages: [], reachedStart: true }),
        read: (source) => messages[source.source_id] ?? [],
      }),
      templates,
      regex,
      rates: async (_date, currency) => (currency === 'EUR' ? 40 : null),
    }),
    templates,
    presets: new PresetStore(join(root, 'presets')),
    regex,
    ledger: store,
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  for (const chat of [BANK, CARD]) templates.upsert(chat, PAY);
  for (const subject of [ALICE, BOB]) {
    owner = subject;
    for (const chat of [BANK, CARD]) {
      store.addSource(subject, {
        provider: 'line', source_id: chat, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-06-01',
      }, {});
    }
    await call('manage_categories', { action: 'add_category', name: 'Food' });
    await call('manage_merchants', { action: 'add_merchant', name: 'Cafe', patterns: ['cafe*'], categories: ['Food'] });
  }
  owner = ALICE;
});

afterEach(async () => {
  await client.close();
  await server.close();
  store.close();
  await regex.close();
  rmSync(root, { recursive: true, force: true });
});

describe('a proposed correction in list_transactions', () => {
  it.each<[string, () => void, Args, Args]>([
    ['message with another amount', () => rewrite('10.00 USD', '11.00 USD'), { amount: '10.00' }, { amount: '11.00' }],
    ['message with another date', () => rewrite('2026-05-20', '2026-05-21'), { date: '2026-05-20' }, { date: '2026-05-21' }],
    ['message with another merchant code', () => rewrite('hotel', 'motel'), { merchant_code: 'hotel' }, { merchant_code: 'motel' }],
    ['message with another stated base amount', () => rewrite('352.00', '353.00'), { base_amount: '352.00' }, { base_amount: '353.00' }],
    ['message without a stated base amount', () => rewrite(' AS 352.00 THB', ''), { base_amount: '352.00' }, { base_amount: null }],
    ['message in a currency with a rate', () => rewrite('10.00 USD 2026-05-20 hotel AS 352.00 THB', '10.00 EUR 2026-05-20 hotel'),
      { currency: 'USD', base_amount: '352.00', rate: null }, { currency: 'EUR', base_amount: '400.00', rate: '40' }],
    ['new alias', () => { templates.upsertAlias(BANK, 'USD', 'EUR'); }, { currency: 'USD' }, { currency: 'EUR' }],
    ['template with another sign', () => { templates.upsert(BANK, { ...PAY, amount_sign: 'credit' }); }, { direction: 'out' }, { direction: 'in' }],
  ])('shows both sets of facts after a %s, and changes nothing else', async (_cause, change, before, after) => {
    pay(BANK, '10.00 USD 2026-05-20 hotel AS 352.00 THB', true);
    await answer('hotel');
    const kept = [stored(), await figures()];
    const checked = await row('hotel');
    expect(checked).toMatchObject({ state: 'checked', needs_review: false, correction: null });

    now += DAY_MS;
    change();
    const shown = await row('hotel');
    const facts = {
      amount: '10.00', currency: 'USD', direction: 'out', date: '2026-05-20', occurred_at: null, account_identifier: null, merchant_code: 'hotel',
      base_amount: '352.00', rate: null,
    };
    expect(facts).toMatchObject(before);
    expect(shown).toEqual({
      ...checked, needs_review: true,
      correction: { id: expect.stringMatching(/^[\da-f-]{36}$/) as string, at: now, old_values: facts, new_values: { ...facts, ...after } },
    });
    expect([stored(), await figures()]).toEqual(kept);

    // On the review list although it is dated before review_from, and in the state checked only.
    expect(await shops(REVIEW)).toEqual(['hotel']);
    expect(await shops({ state: 'checked' })).toEqual(['hotel']);
    for (const filter of [{ state: 'open' }, { state: 'auto' }, { state: 'suggested' }, { state: 'unidentified' }, { needs_review: false }]) {
      expect(await shops(filter), JSON.stringify(filter)).toEqual([]);
    }
    expect(await shops({ changed_since: '2026-06-06' })).toEqual(['hotel']);
    const { changes } = (await list({ include_changes: true })).transactions[0] as unknown as { changes: Args[] };
    const classification = { state: 'checked', reversal: false };
    expect(changes.map(({ kind }) => kind)).toEqual(['new', 'correction_proposed']);
    expect(changes[1]).toEqual({
      kind: 'correction_proposed', at: now, old_values: { ...facts, ...classification }, new_values: { ...facts, ...after, ...classification },
    });
  });

  it('shows the more precise time of the fetched copy that replaced an imported message', async () => {
    templates.upsert(BANK, { ...PAY, pattern: PAY.pattern.replace('(?<date>\\S+)', '\\S+') });
    pay(BANK, '10.00 THB 2026-06-05 shop', true);
    await answer('shop');
    const kept = [stored(), await figures()];
    const [imported] = messages[BANK];
    messages[BANK] = [{ ...imported, id: 'fetched', createdAtMs: imported.createdAtMs + 20_000, imported: false }];
    const { transactions } = await list({ filter: { ...REVIEW, state: 'checked' } });
    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toMatchObject({
      occurred_at: imported.createdAtMs,
      correction: { old_values: { occurred_at: imported.createdAtMs }, new_values: { occurred_at: imported.createdAtMs + 20_000 } },
    });
    expect([stored(), await figures()]).toEqual(kept);
  });

  it('shows the base amount of the proposed facts once their rate is known, and keeps the proposal', async () => {
    pay(BANK, '10.00 THB 2026-06-05 shop');
    await answer('shop');
    rewrite('10.00 THB', '10.00 USD');
    const first = (await row('shop')).correction!;
    expect(first.new_values).toMatchObject({ currency: 'USD', base_amount: null, rate: null });
    store.publishRefresh(ALICE, [], [], [], [{ date: '2026-06-05', currency: 'USD', rate: 33.5 }]);
    const later = await row('shop');
    expect(later).toMatchObject({ amount: '10.00', currency: 'THB', base_amount: '10.00', rate: null });
    expect(later.correction).toEqual({ ...first, new_values: { ...first.new_values, base_amount: '335.00', rate: '33.5' } });
  });

  it('needs review on a marked duplicate too, and is off the list once withdrawn', async () => {
    pay(BANK, '1.00 THB 2026-06-05 shop');
    pay(BANK, '2.00 THB 2026-06-05 copy');
    await answer('shop', 'copy');
    database().prepare("UPDATE ledger_transactions SET duplicate_of = (SELECT id FROM ledger_transactions WHERE merchant_code = 'shop') WHERE merchant_code = 'copy'").run();
    rewrite('2.00 THB', '3.00 THB');
    expect(await shops(REVIEW)).toEqual(['copy']);
    rewrite('3.00 THB', '2.00 THB');
    expect(await shops(REVIEW)).toEqual([]);
    expect((await row('copy')).correction).toBeNull();
  });

  it('keeps the proposals of two owners of one chat apart', async () => {
    pay(BANK, '1.00 THB 2026-06-05 shop');
    await answer('shop');
    owner = BOB;
    await list();
    rewrite('1.00 THB', '2.00 THB');
    expect(await row('shop')).toMatchObject({ state: 'unidentified', amount: '2.00', correction: null });
    expect((await call('ledger_status')).sources[0].transactions).toEqual({ open: 1, needs_review: 1, proposed_corrections: 0 });
    owner = ALICE;
    expect(await row('shop')).toMatchObject({ state: 'checked', amount: '1.00', correction: { new_values: { amount: '2.00' } } });
    expect(database().prepare('SELECT owner, decision FROM ledger_corrections').all()).toEqual([{ owner: ALICE, decision: 'pending' }]);
  });
});

describe('a proposed correction and an ack_token', () => {
  it('is still pending after its page is acknowledged, and does not make a page read before it stale', async () => {
    for (const text of ['1.00 THB 2026-06-05 cafe_1', '2.00 THB 2026-06-05 shop', '3.00 THB 2026-06-05 cafe_2']) pay(BANK, text);
    await answer('shop');
    const before = await list({ filter: REVIEW });
    expect(before.transactions.map((entry) => entry.merchant_code)).toEqual(['cafe_1', 'cafe_2']);
    rewrite('2.00 THB', '2.50 THB');
    const after = await list({ filter: REVIEW });
    expect(after.transactions.map((entry) => [entry.merchant_code, entry.state])).toEqual([['cafe_1', 'auto'], ['shop', 'checked'], ['cafe_2', 'auto']]);
    const { correction } = after.transactions[1];

    // The proposal came after the first page and is no part of what its token covers.
    expect(after.ack_token).toBe(before.ack_token);
    expect(await call('classify_transactions', { acknowledge: [before.ack_token] }))
      .toMatchObject({ checked: 2, open: 0, open_on_pages: 0 });
    const [left, ...others] = (await list({ filter: REVIEW })).transactions;
    expect(others).toEqual([]);
    expect(left).toMatchObject({ merchant_code: 'shop', state: 'checked', amount: '2.00', correction });
    // Another answer decides nothing about the facts either.
    await call('classify_transactions', { answers: [{ transaction_id: left.id, refunded: true }] });
    expect(await row('shop')).toMatchObject({ refunded: true, needs_review: true, correction });
  });
});

describe('proposed corrections in ledger_status', () => {
  it('are counted per source, like the rows of the matching list, and among those that need review', async () => {
    for (const shop of ['b1', 'b2', 'b3']) pay(BANK, `1.00 THB 2026-05-05 ${shop}`);
    for (const shop of ['k1', 'k2']) pay(CARD, `1.00 THB 2026-06-05 ${shop}`);
    await answer('b1', 'b2', 'k1');
    rewrite('1.00 THB', '4.00 THB');
    const { sources } = await call('ledger_status');
    expect(sources.map(({ source_id, transactions }) => [source_id, transactions])).toEqual([
      [BANK, { open: 1, needs_review: 2, proposed_corrections: 2 }], [CARD, { open: 1, needs_review: 2, proposed_corrections: 1 }],
    ]);
    for (const { source_id: source, transactions } of sources) {
      expect(await shops({ ...REVIEW, state: 'checked', sources: [source] })).toHaveLength(transactions.proposed_corrections);
      expect(await shops({ ...REVIEW, sources: [source] })).toHaveLength(transactions.needs_review);
    }
  });
});
````

The existing test files:

````diff
--- a/packages/bank-mcp/src/contracts.test.ts
+++ b/packages/bank-mcp/src/contracts.test.ts
@@ -479,2 +479,6 @@ describe('contract: Ledger data model', () => {
     ],
+    ledger_corrections: [
+      'id', 'transaction_id', 'proposed_at', 'amount', 'currency', 'direction', 'date', 'occurred_at', 'account_identifier', 'merchant_code',
+      'stated_base_amount', 'decision', 'decided_at',
+    ],
     ledger_changes: ['transaction_id', 'kind', 'at', 'old_values', 'new_values'],
--- a/packages/bank-mcp/src/ledger/ledger-store.test.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.test.ts
@@ -33,3 +33,3 @@ describe('LedgerStore lifecycle', () => {
         expect.arrayContaining([
-          'ledger_accounts', 'ledger_categories', 'ledger_changes', 'ledger_classification_trace', 'ledger_idempotency', 'ledger_merchant_categories',
+          'ledger_accounts', 'ledger_categories', 'ledger_changes', 'ledger_classification_trace', 'ledger_corrections', 'ledger_idempotency', 'ledger_merchant_categories',
           'ledger_merchant_patterns', 'ledger_merchants', 'ledger_messages', 'ledger_owners',
@@ -40,3 +40,3 @@ describe('LedgerStore lifecycle', () => {
       try {
-        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }, { step: 11 }]);
+        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }, { step: 11 }, { step: 12 }]);
       } finally {
@@ -94,3 +94,3 @@ describe('LedgerStore lifecycle', () => {
         ]);
-        expect(check.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }, { step: 11 }]);
+        expect(check.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }, { step: 11 }, { step: 12 }]);
       } finally {
@@ -129,3 +129,3 @@ describe('LedgerStore lifecycle', () => {
       try {
-        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }, { step: 11 }]);
+        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }, { step: 11 }, { step: 12 }]);
       } finally {
@@ -182,3 +182,3 @@ describe('LedgerStore lifecycle', () => {
       const applied = applySchemaSteps(db, undefined, 1500);
-      expect(applied).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
+      expect(applied).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
       const [[owner], [source]] = before as object[][];
@@ -199,2 +199,3 @@ describe('LedgerStore lifecycle', () => {
         { step: 11, applied_at: 1500 },
+        { step: 12, applied_at: 1500 },
       ]);
@@ -206,3 +207,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 5 to 11 and values what is in the base currency', () => {
+  it('adds steps 5 to 12 and values what is in the base currency', () => {
     const db = new Database(':memory:');
@@ -220,3 +221,3 @@ describe('LedgerStore lifecycle', () => {
       const [thb, usd] = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([5, 6, 7, 8, 9, 10, 11]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
       const added = { fx_rate: null, balance_mismatch: 0, balance: null, balance_currency: null, merchant_id: null };
@@ -229,3 +230,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 3 to 11 to a ledger that has messages', () => {
+  it('adds steps 3 to 12 to a ledger that has messages', () => {
     const db = new Database(':memory:');
@@ -241,3 +242,3 @@ describe('LedgerStore lifecycle', () => {
       const [before] = db.prepare('SELECT * FROM ledger_messages').all() as object[];
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
       expect(db.prepare('SELECT * FROM ledger_messages').all())
@@ -249,3 +250,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 4 to 11 to a ledger at step 3 and keeps its rows', () => {
+  it('adds steps 4 to 12 to a ledger at step 3 and keeps its rows', () => {
     const db = new Database(':memory:');
@@ -262,3 +263,3 @@ describe('LedgerStore lifecycle', () => {
       const before = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12]);
       const [[source], [transaction]] = before as object[][];
@@ -271,3 +272,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 7 to 11 and marks the messages whose last read found no template', () => {
+  it('adds steps 7 to 12 and marks the messages whose last read found no template', () => {
     const db = new Database(':memory:');
@@ -294,3 +295,3 @@ describe('LedgerStore lifecycle', () => {
       add('read-again', 'new', 'unreadable', 'revised');
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([7, 8, 9, 10, 11]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([7, 8, 9, 10, 11, 12]);
       expect(db.prepare('SELECT message_id, unreadable, reread_due FROM ledger_messages ORDER BY id').all()).toEqual([
@@ -305,3 +306,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 6 to 11 to a ledger at step 5 and keeps its rows', () => {
+  it('adds steps 6 to 12 to a ledger at step 5 and keeps its rows', () => {
     const db = new Database(':memory:');
@@ -318,3 +319,3 @@ describe('LedgerStore lifecycle', () => {
       const before = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([6, 7, 8, 9, 10, 11]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([6, 7, 8, 9, 10, 11, 12]);
       const [[source], transactions] = before as object[][];
@@ -361,3 +362,3 @@ describe('LedgerStore lifecycle', () => {
 describe('LedgerStore classification step', () => {
-  it('adds steps 9 to 11 to a ledger at step 8: revision 1 for each owner, an empty trace and unchanged rows', () => {
+  it('adds steps 9 to 12 to a ledger at step 8: revision 1 for each owner, an empty trace and unchanged rows', () => {
     const db = new Database(':memory:');
@@ -377,3 +378,3 @@ describe('LedgerStore classification step', () => {
       const [owners, categories, sources, transactions] = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([9, 10, 11]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([9, 10, 11, 12]);
       expect(rows()).toEqual([
@@ -388,3 +389,3 @@ describe('LedgerStore classification step', () => {
 
-  it('adds steps 10 and 11 to a ledger at step 9: no merchant, and the answers and the trace unchanged', () => {
+  it('adds steps 10 to 12 to a ledger at step 9: no merchant, and the answers and the trace unchanged', () => {
     const db = new Database(':memory:');
@@ -407,3 +408,3 @@ describe('LedgerStore classification step', () => {
       const before = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([10, 11]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([10, 11, 12]);
       const transactions = before.pop()!.map((row) => ({ ...row, merchant_id: null }));
@@ -416,3 +417,3 @@ describe('LedgerStore classification step', () => {
 
-  it('adds step 11 to a ledger at step 10: no tag, and every row unchanged', () => {
+  it('adds steps 11 and 12 to a ledger at step 10: no tag, and every row unchanged', () => {
     const db = new Database(':memory:');
@@ -434,3 +435,3 @@ describe('LedgerStore classification step', () => {
       const before = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([11]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([11, 12]);
       expect(rows()).toEqual(before);
@@ -445,2 +446,37 @@ describe('LedgerStore classification step', () => {
 
+describe('LedgerStore corrections step', () => {
+  it('adds step 12 to a ledger at step 11: no proposal, every row unchanged, and one pending proposal per transaction', () => {
+    const db = new Database(':memory:');
+    try {
+      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 11), 1000);
+      db.exec(`
+        INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 4, 5, 6, 2);
+        INSERT INTO ledger_tags (owner, name, name_key, revision, created_at, updated_at) VALUES ('u-alice', 'Trip', 'trip', 1, 5, 5);
+        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
+          VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
+        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, refunded)
+          VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'checked', 1);
+        INSERT INTO ledger_transaction_tags VALUES ('u-alice', 't1', 1);
+      `);
+      const rows = (): unknown[] => ['ledger_owners', 'ledger_tags', 'ledger_sources', 'ledger_transactions', 'ledger_transaction_tags']
+        .map((table) => db.prepare(`SELECT * FROM ${table}`).all());
+      const before = rows();
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([12]);
+      expect(rows()).toEqual(before);
+      expect(db.prepare('SELECT COUNT(*) FROM ledger_corrections').pluck().get()).toBe(0);
+
+      const propose = (id: string, decision: string, decidedAt: number | null): unknown => db.prepare(`
+        INSERT INTO ledger_corrections (id, owner, transaction_id, proposed_at, amount, currency, direction, date, decision, decided_at)
+        VALUES (?, 'u-alice', 't1', 7, 200, 'THB', 'out', '2026-01-02', ?, ?)
+      `).run(id, decision, decidedAt);
+      propose('k1', 'replaced', 8);
+      propose('k2', 'pending', null);
+      expect(() => propose('k3', 'pending', null)).toThrow(/UNIQUE/);
+      expect(() => propose('k4', 'rejected', null)).toThrow(/CHECK/);
+    } finally {
+      db.close();
+    }
+  });
+});
+
 const NOW = Date.parse('2026-05-31T12:00:00Z');
@@ -1157,3 +1193,3 @@ describe('LedgerStore found messages', () => {
     expect(publish([outcome('m1')], { ids: ['m1'], afterSeq: 0 })).toBe(1);
-    expect(store.transactionCounts(ALICE, source)).toEqual({ open: 1, needs_review: 1 });
+    expect(store.transactionCounts(ALICE, source)).toEqual({ open: 1, needs_review: 1, proposed_corrections: 0 });
     expect(store.lastSeq(ALICE)).toBe(1);
@@ -1166,3 +1202,3 @@ describe('LedgerStore found messages', () => {
     expect(publish([], { ids: ['m1'], afterSeq: store.lastSeq(ALICE) })).toBe(0);
-    expect(store.transactionCounts(ALICE, source)).toEqual({ open: 1, needs_review: 0 });
+    expect(store.transactionCounts(ALICE, source)).toEqual({ open: 1, needs_review: 0, proposed_corrections: 0 });
     store.close();
@@ -1181,3 +1217,3 @@ describe('LedgerStore found messages', () => {
     publish([outcome('m1')]);
-    expect(store.transactionCounts(ALICE, source)).toEqual({ open: 1, needs_review: 1 });
+    expect(store.transactionCounts(ALICE, source)).toEqual({ open: 1, needs_review: 1, proposed_corrections: 0 });
     store.close();
--- a/packages/bank-mcp/src/ledger/refresh.test.ts
+++ b/packages/bank-mcp/src/ledger/refresh.test.ts
@@ -170,3 +170,3 @@ describe('refresh: ingest', () => {
     const [source] = store.listSources(OWNER).sources;
-    expect(store.transactionCounts(OWNER, source)).toEqual({ open: 1, needs_review: 1 });
+    expect(store.transactionCounts(OWNER, source)).toEqual({ open: 1, needs_review: 1, proposed_corrections: 0 });
   });
@@ -426,3 +426,3 @@ describe('refresh: changed messages', () => {
     expect(facts()).toEqual(before);
-    expect(changes()).toEqual([]);
+    expect(changes().map((entry) => entry.kind)).toEqual(['correction_proposed']);
   });
@@ -1101,3 +1101,3 @@ describe('refresh: changed templates', () => {
     expect(transactions()).toEqual(before);
-    expect(changes()).toEqual([]);
+    expect(kinds()).toEqual(['correction_proposed']);
   });
@@ -1483,2 +1483,140 @@ describe('refresh: reversals', () => {
 
+describe('refresh: proposed corrections', () => {
+  interface Proposal { id: string; proposed_at: number; amount: number; decision: string; decided_at: number | null }
+  const proposals = (): Proposal[] =>
+    db.prepare('SELECT id, proposed_at, amount, decision, decided_at FROM ledger_corrections ORDER BY seq').all() as Proposal[];
+  const decisions = (): unknown[] => proposals().map(({ amount, decision }) => [amount, decision]);
+  const kinds = (): string[] => changes().map((entry) => entry.kind);
+  /** Refreshes with another text of the one message, a second later. */
+  const change = async (text: string): Promise<void> => {
+    now += 1000;
+    hold(message('m1', text));
+    await refresh();
+  };
+  /** What the owner decides; the tool for it comes with a later task. */
+  const decide = (decision: 'accepted' | 'rejected'): void => {
+    const [{ id, amount }] = proposals().slice(-1);
+    db.prepare('UPDATE ledger_corrections SET decision = ?, decided_at = ? WHERE id = ?').run(decision, now, id);
+    if (decision === 'accepted') db.prepare('UPDATE ledger_transactions SET amount = ?, base_amount = ?').run(amount, amount);
+  };
+
+  beforeEach(async () => {
+    store.addCategory(OWNER, 'Food', {});
+    hold(message('m1', 'PAY 1 THB'));
+    await refresh();
+    store.classify(OWNER, { answers: [{ transaction_id: transactions()[0].id, category: 'Food' }] }, {});
+  });
+
+  it('proposes other facts once, with a log entry of both sets, and touches nothing else', async () => {
+    const before = transactions();
+    await change('PAY 2 THB at SHOP');
+    const [{ id, ...proposal }] = proposals();
+    expect(proposal).toEqual({ proposed_at: now, amount: 200, decision: 'pending', decided_at: null });
+    await refresh();
+    await change('Dear customer: PAY 2 THB at SHOP');
+    expect(proposals()).toEqual([{ id, ...proposal }]);
+    expect(transactions()).toEqual(before);
+    const [entry, ...others] = changes();
+    expect(others).toEqual([]);
+    expect(entry).toMatchObject({ transaction_id: before[0].id, kind: 'correction_proposed', at: proposal.proposed_at });
+    expect(JSON.parse(entry.old_values!)).toMatchObject({ amount: 100, merchant_code: null, state: 'checked', base_amount: 100 });
+    expect(JSON.parse(entry.new_values!)).toMatchObject({ amount: 200, merchant_code: 'SHOP', state: 'checked', base_amount: 200 });
+  });
+
+  it('replaces it under a new id when a later read gives other facts', async () => {
+    await change('PAY 2 THB');
+    await change('PAY 3 THB');
+    const [first, second] = proposals();
+    expect(first).toMatchObject({ amount: 200, decision: 'replaced', decided_at: now });
+    expect(second).toMatchObject({ amount: 300, decision: 'pending', proposed_at: now, decided_at: null });
+    expect(second.id).not.toBe(first.id);
+    expect(kinds()).toEqual(['correction_proposed', 'correction_proposed']);
+  });
+
+  it('withdraws it when a later read gives the stored facts, and proposes the same facts anew after that', async () => {
+    await change('PAY 2 THB');
+    await change('PAY 1.00 THB');
+    expect(proposals()).toMatchObject([{ decision: 'withdrawn', decided_at: now }]);
+    expect(kinds()).toEqual(['correction_proposed']);
+    await change('PAY 2 THB');
+    expect(decisions()).toEqual([[200, 'withdrawn'], [200, 'pending']]);
+  });
+
+  it('withdraws it when no template reads the message any more, after a new text or a template write', async () => {
+    await change('PAY 2 THB');
+    await change('gone wrong');
+    expect(decisions()).toEqual([[200, 'withdrawn']]);
+    await change('PAY 2 THB');
+    templates.setActive('c-1', 'pay', false);
+    await refresh();
+    expect(decisions()).toEqual([[200, 'withdrawn'], [200, 'withdrawn']]);
+    expect(kinds()).toEqual(['correction_proposed', 'unreadable', 'correction_proposed', 'unreadable']);
+  });
+
+  it('keeps it while the template fails to run, and follows the read that succeeds later', async () => {
+    await change('PAY 2 THB');
+    const before = proposals();
+    regex.failing.set('PAY 3 THB', 'timeout');
+    await change('PAY 3 THB');
+    expect(proposals()).toEqual(before);
+    regex.failing.clear();
+    await refresh();
+    expect(decisions()).toEqual([[200, 'replaced'], [300, 'pending']]);
+  });
+
+  it('does not propose rejected facts again, and withdraws another proposal for them', async () => {
+    await change('PAY 2 THB');
+    decide('rejected');
+    await change('Again: PAY 2 THB');
+    expect(decisions()).toEqual([[200, 'rejected']]);
+    await change('PAY 3 THB');
+    expect(decisions()).toEqual([[200, 'rejected'], [300, 'pending']]);
+    await change('PAY 2 THB');
+    expect(decisions()).toEqual([[200, 'rejected'], [300, 'withdrawn']]);
+  });
+
+  it('forgets every rejection once another correction is accepted', async () => {
+    await change('PAY 2 THB');
+    decide('rejected');
+    await change('PAY 3 THB');
+    decide('accepted');
+    await change('PAY 2 THB');
+    expect(decisions()).toEqual([[200, 'rejected'], [300, 'accepted'], [200, 'pending']]);
+  });
+
+  it('proposes no reversal mark alone, and no stated account amount of a transaction in the base currency', async () => {
+    const captured = 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+)(?: =(?<amount>\\S+) (?<currency>\\S+))?';
+    templates.upsert('c-1', { ...TEMPLATE, pattern: captured, reversal: true });
+    await refresh();
+    await change('PAY 1 THB =5 THB');
+    expect(proposals()).toEqual([]);
+    expect(kinds()).toEqual([]);
+    // Nor is the mark part of the values logged for another amount.
+    await change('PAY 2 THB =5 THB');
+    const [entry] = changes();
+    for (const values of [entry.old_values, entry.new_values]) expect(JSON.parse(values!)).toMatchObject({ state: 'checked', reversal: false });
+  });
+
+  it('proposes nothing when only the missing rate of a transaction arrived', async () => {
+    hold(message('m1', 'PAY 1 THB'), message('m2', 'PAY 10 USD'));
+    await refresh();
+    const [, { id }] = transactions();
+    store.classify(OWNER, { answers: [{ transaction_id: id, category: 'Food' }] }, {});
+    quotes.set('2026-06-01 USD', 33);
+    now += 30 * 60_000;
+    hold(message('m1', 'PAY 1 THB'), message('m2', 'PAY 10.00 USD'));
+    await refresh();
+    expect(kinds()).toEqual(['valued']);
+    expect(proposals()).toEqual([]);
+  });
+
+  it('leaves the proposal as it was when the write fails', async () => {
+    await change('PAY 2 THB');
+    const before = proposals();
+    db.exec(`CREATE TRIGGER fail BEFORE INSERT ON ledger_changes BEGIN SELECT RAISE(ABORT, 'injected'); END`);
+    await expect(change('PAY 3 THB')).rejects.toThrow('injected');
+    expect(proposals()).toEqual(before);
+  });
+});
+
 describe('requestRange: marks', () => {
@@ -1505,3 +1643,3 @@ describe('requestRange: marks', () => {
     await refresh();
-    expect(store.transactionCounts(OWNER, source)).toEqual({ open: 1, needs_review: 1 });
+    expect(store.transactionCounts(OWNER, source)).toEqual({ open: 1, needs_review: 1, proposed_corrections: 0 });
   });
@@ -1524,3 +1662,3 @@ describe('requestRange: marks', () => {
     expect(transactions()).toEqual(before);
-    expect(store.transactionCounts(OWNER, source)).toEqual({ open: 1, needs_review: 0 });
+    expect(store.transactionCounts(OWNER, source)).toEqual({ open: 1, needs_review: 0, proposed_corrections: 0 });
   });
@@ -1541,3 +1679,3 @@ describe('requestRange: a template change', () => {
     expect(transactions()).toHaveLength(2);
-    expect(store.transactionCounts(OWNER, source)).toEqual({ open: 2, needs_review: 1 });
+    expect(store.transactionCounts(OWNER, source)).toEqual({ open: 2, needs_review: 1, proposed_corrections: 0 });
     regex.calls.length = 0;
--- a/packages/bank-mcp/src/ledger/refresher.test.ts
+++ b/packages/bank-mcp/src/ledger/refresher.test.ts
@@ -445,3 +445,3 @@ describe('requestRange', () => {
     await caughtUp;
-    expect(store.transactionCounts(OWNER, sources()[0])).toEqual({ open: 1, needs_review: 0 });
+    expect(store.transactionCounts(OWNER, sources()[0])).toEqual({ open: 1, needs_review: 0, proposed_corrections: 0 });
     await tick();
@@ -449,3 +449,3 @@ describe('requestRange', () => {
     expect(await asked).toEqual({ ...DONE, transactionsAdded: 1 });
-    expect(store.transactionCounts(OWNER, sources()[0])).toEqual({ open: 1, needs_review: 1 });
+    expect(store.transactionCounts(OWNER, sources()[0])).toEqual({ open: 1, needs_review: 1, proposed_corrections: 0 });
   });
--- a/packages/bank-mcp/src/ledger/template-check.test.ts
+++ b/packages/bank-mcp/src/ledger/template-check.test.ts
@@ -175,3 +175,3 @@ describe('template check: changed transactions', () => {
     const { changed } = await refresher.templateEffect(OWNER, taken);
-    expect(changed).toEqual([{ seq: 1, id: expect.any(String), before: expect.objectContaining({ reversal: false }), after: { ...changed[0].before, reversal: true } }]);
+    expect(changed).toEqual([{ seq: 1, id: expect.any(String), kind: 'revised', before: expect.objectContaining({ reversal: false }), after: { ...changed[0].before, reversal: true } }]);
     db.prepare('UPDATE ledger_transactions SET reversal = 1 WHERE seq = 1').run();
@@ -181,3 +181,3 @@ describe('template check: changed transactions', () => {
 
-  it('leaves out a checked transaction', async () => {
+  it('gives other facts of a checked transaction as a proposal, unless they are pending or rejected', async () => {
     messages('PAY 1 of 10 THB');
@@ -185,6 +185,16 @@ describe('template check: changed transactions', () => {
     db.prepare("UPDATE ledger_transactions SET state = 'checked'").run();
-    for (const after of [set(SECOND), set()]) {
-      const effect = await refresher.templateEffect(OWNER, snapshot({ before: set(OF), after, written: [] }));
-      expect([effect.changed, effect.noLongerRead]).toEqual([[], 0]);
+    const effect = (after: TemplateSet): Promise<TemplateEffect> =>
+      refresher.templateEffect(OWNER, snapshot({ before: set(OF), after, written: [] }));
+    const { changed } = await effect(set(SECOND));
+    expect(changed).toMatchObject([{ seq: 1, kind: 'correction_proposed', before: { amount: 100 }, after: { amount: 1000, state: 'checked' } }]);
+    expect(await effect(set())).toMatchObject({ changed: [], noLongerRead: 0 });
+
+    const tokens = new Set([snapshot({ before: set(OF), after: set(SECOND) }).token]);
+    await ingest(set(SECOND));
+    for (const decision of [null, 'rejected']) {
+      if (decision) db.prepare('UPDATE ledger_corrections SET decision = ?, decided_at = 1').run(decision);
+      expect((await effect(set(SECOND))).changed).toEqual([]);
+      tokens.add(snapshot({ before: set(OF), after: set(SECOND) }).token);
     }
+    expect(tokens.size).toBe(3);
   });
--- a/packages/bank-mcp/src/tools/ledger-tools.test.ts
+++ b/packages/bank-mcp/src/tools/ledger-tools.test.ts
@@ -842,3 +842,3 @@ describe('request_range', () => {
     expect(review.map((row) => row.date)).toEqual(['2026-01-05', '2026-01-06', '2026-03-10']);
-    expect(body(await call({}, 'ledger_status')).sources?.[0].transactions).toEqual({ open: 4, needs_review: 3 });
+    expect(body(await call({}, 'ledger_status')).sources?.[0].transactions).toEqual({ open: 4, needs_review: 3, proposed_corrections: 0 });
   });
--- a/packages/bank-mcp/src/tools/list-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.test.ts
@@ -524,3 +524,3 @@ describe('list_transactions answer', () => {
         merchant: null, category: null, suggested_categories: [], reversal: false, refunded: false, tags: [],
-        needs_review: true, counts_in_totals: true, possible_duplicates: [],
+        needs_review: true, counts_in_totals: true, possible_duplicates: [], correction: null,
       }],
--- a/packages/bank-mcp/src/tools/manage-templates.test.ts
+++ b/packages/bank-mcp/src/tools/manage-templates.test.ts
@@ -323,2 +323,81 @@ describe('manage_templates: the effect', () => {
 
+  describe('with checked transactions', () => {
+    const amount = (group: string): Record<string, unknown> => ({ ...PAY, pattern: group });
+    const FIRST = amount('PAY (?<original_amount>\\d+) of \\d+ (?<original_currency>[A-Z]{3})');
+    const SECOND = amount('PAY \\d+ of (?<original_amount>\\d+) (?<original_currency>[A-Z]{3})');
+    const check = async (...ids: string[]): Promise<void> => {
+      await client.callTool({ name: 'classify_transactions', arguments: { answers: ids.map((id) => ({ transaction_id: id, category: 'internal transfer' })) } });
+    };
+    /** Id, old and new amount of the proposals on the review list. */
+    const proposals = async (): Promise<unknown[]> => (await transactions()).filter((row) => row.correction)
+      .map((row) => [row.id, row.correction.old_values, row.correction.new_values]);
+
+    it('shows open changes and proposed corrections with old and new values, and the write makes just these', async () => {
+      hold(ALICE, 'PAY 1 of 10 THB', 'PAY 2 of 20 THB', 'PAY 3 of 3 THB', 'PAY 4 of 40 THB');
+      await confirm(upsert(FIRST));
+      const [open, second, same, fourth] = await transactions();
+      await check(second.id, same.id, fourth.id);
+      const before = await transactions();
+      const first = await body(upsert(SECOND, { limit: 2 }));
+      const page = first.effect.changed_transactions;
+      expect(page).toMatchObject({
+        count: 3, proposed_corrections: 2,
+        items: [
+          { id: open.id, kind: 'revised', old_values: { amount: '1.00' }, new_values: { amount: '10.00' } },
+          { id: second.id, kind: 'correction_proposed', old_values: { amount: '2.00', state: 'checked' }, new_values: { amount: '20.00', state: 'checked' } },
+        ],
+      });
+      const rest = (await body(upsert(SECOND, { limit: 2, cursor: page.next_cursor }))).effect.changed_transactions;
+      expect(rest).toMatchObject({ count: 3, proposed_corrections: 2, items: [{ id: fourth.id, kind: 'correction_proposed' }], next_cursor: null });
+      expect(await transactions()).toEqual(before);
+
+      expect((await body(upsert(SECOND, { confirm_token: first.confirm_token }))).status).toBe('saved');
+      const facts = ({ state: _state, reversal: _reversal, ...values }: Body): Body => values;
+      expect(await proposals()).toEqual([page.items[1], rest.items[0]].map((item: Body) => [item.id, facts(item.old_values), facts(item.new_values)]));
+      expect((await transactions())[0]).toMatchObject({ amount: '10.00', correction: null });
+      // A write that leaves the reading as it is causes no proposal again.
+      expect((await body(upsert({ ...SECOND, type: 'transfer' }))).effect.changed_transactions).toMatchObject({ count: 0, proposed_corrections: 0 });
+    });
+
+    it('never shows those of another owner, whose own refresh proposes them', async () => {
+      register(BOB);
+      hold(ALICE, 'PAY 1 of 10 THB');
+      hold(BOB, 'PAY 2 of 20 THB');
+      await confirm(upsert(FIRST));
+      owner = BOB;
+      const [bobs] = await transactions();
+      await check(bobs.id);
+      owner = ALICE;
+      await check((await transactions())[0].id);
+      const first = await body(upsert(SECOND));
+      expect(first.effect.changed_transactions).toMatchObject({ count: 1, proposed_corrections: 1 });
+      expect(JSON.stringify(first)).not.toContain(bobs.id);
+      await body(upsert(SECOND, { confirm_token: first.confirm_token }));
+      owner = BOB;
+      expect(await proposals()).toEqual([[bobs.id, expect.objectContaining({ amount: '2.00' }), expect.objectContaining({ amount: '20.00' })]]);
+    });
+
+    it('refuses the confirmation after a new proposal or a decision', async () => {
+      hold(ALICE, 'PAY 1 of 10 THB');
+      await confirm(upsert(FIRST));
+      const [{ id }] = await transactions();
+      await check(id);
+      const { db } = store as unknown as { db: import('better-sqlite3').Database };
+      const propose = db.prepare(`
+        INSERT INTO ledger_corrections (id, owner, transaction_id, proposed_at, amount, currency, direction, date)
+        VALUES ('k1', ?, ?, 1, 700, 'THB', 'out', '2026-06-01')
+      `);
+      for (const change of [
+        () => propose.run(ALICE, id), () => db.prepare("UPDATE ledger_corrections SET decision = 'rejected', decided_at = 2").run(),
+      ]) {
+        const { confirm_token } = await body(upsert(SECOND));
+        const before = file();
+        change();
+        expect((await body(upsert(SECOND, { confirm_token }))).error).toMatchObject({ code: 'conflict', details: { reason: 'effect_outdated' } });
+        expect(file()).toBe(before);
+      }
+      expect((await confirm(upsert(SECOND))).status).toBe('saved');
+    });
+  });
+
   it('counts transactions that no template would read any more', async () => {
--- a/tests/smoke/mock-line-smoke.test.ts
+++ b/tests/smoke/mock-line-smoke.test.ts
@@ -313,3 +313,3 @@ describe.sequential('mock-backed LINE smoke', () => {
 
-      expect(await counts()).toEqual({ open: 3, needs_review: 3 });
+      expect(await counts()).toEqual({ open: 3, needs_review: 3, proposed_corrections: 0 });
       const first = readLedger();
@@ -324,3 +324,3 @@ describe.sequential('mock-backed LINE smoke', () => {
 
-      expect(await counts()).toEqual({ open: 3, needs_review: 3 });
+      expect(await counts()).toEqual({ open: 3, needs_review: 3, proposed_corrections: 0 });
       expect(readLedger()).toEqual(first);
@@ -391,3 +391,3 @@ describe.sequential('mock-backed LINE smoke', () => {
         .toMatchObject(stored.slice(0, 2).map(({ id }) => ({ id, state: 'checked', needs_review: false })));
-      expect(await counts()).toEqual({ open: 1, needs_review: 1 });
+      expect(await counts()).toEqual({ open: 1, needs_review: 1, proposed_corrections: 0 });
       const db = new Database(bankDb, { readonly: true });
````

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/ledger packages/bank-mcp/src/tools packages/bank-mcp/src/contracts.test.ts`
Expected: FAIL. `ledger/corrections.test.ts` does not find `./corrections`; there is no table `ledger_corrections`, no row has `correction`, and the counts have no `proposed_corrections`.

- [ ] **Step 3: Add the rule**

`packages/bank-mcp/src/ledger/corrections.ts`:

````ts
import type { MessageRead, TransactionFacts } from './facts';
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
````

- [ ] **Step 4: Add the table and use the rule in the refresh and in the reads of the store**

````diff
--- a/packages/bank-mcp/src/ledger/filter-sql.ts
+++ b/packages/bank-mcp/src/ledger/filter-sql.ts
@@ -14,3 +14,7 @@ const FOUND = `EXISTS (
   WHERE m.transaction_id = t.id AND t.seq > f.after_seq)`;
-export const NEEDS_REVIEW = `(${OPEN} AND (t.date >= s.review_from OR ${FOUND}) AND t.duplicate_of IS NULL)`;
+/** A read of the message of a checked transaction gave other facts, and the owner has not decided yet. */
+export const HAS_CORRECTION = `EXISTS (
+  SELECT 1 FROM ledger_corrections k WHERE k.transaction_id = t.id AND k.decision = 'pending')`;
+/** A proposed correction needs review whatever the date, also on a marked duplicate. */
+export const NEEDS_REVIEW = `((${OPEN} AND (t.date >= s.review_from OR ${FOUND}) AND t.duplicate_of IS NULL) OR ${HAS_CORRECTION})`;
 /** False for each mark and for the built-in category, internal transfer, whatever the state. */
--- a/packages/bank-mcp/src/ledger/filter.ts
+++ b/packages/bank-mcp/src/ledger/filter.ts
@@ -56,3 +56,3 @@ export const FILTER_SCHEMA = {
     state: { type: 'string', enum: [...STATES], description: '"open" is every state but "checked".' },
-    needs_review: { type: 'boolean', description: 'true: open, dated on or after the review_from of its source or found by request_range, and not a marked duplicate. false: the others.' },
+    needs_review: { type: 'boolean', description: 'true: open, dated on or after the review_from of its source or found by request_range, and not a marked duplicate; or checked with a proposed correction, whatever its date. false: the others.' },
     changed_since: { type: 'string', description: 'YYYY-MM-DD in the owner timezone: rows stored or changed on or after this day, whatever their transaction date.' },
--- a/packages/bank-mcp/src/ledger/ledger-store.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.ts
@@ -14,2 +14,5 @@ import {
 } from './merchants';
+import {
+  NO_CORRECTIONS, correctionStep, readFactsOf, storedFacts, type CorrectionHistory, type StatedFacts,
+} from './corrections';
 import { LEDGER_SCHEMA_STEPS, applySchemaSteps, type SchemaStep } from './schema';
@@ -21,3 +24,3 @@ import { UNCATEGORISED, type TransactionFilter } from './filter';
 import {
-  ACCOUNT_JOIN, CATEGORY_JOIN, COUNTS_IN_TOTALS, LEFT_OUT_REASON, MERCHANT_JOIN, MINOR_DIGITS_FUNCTION, NEEDS_REVIEW, OPEN,
+  ACCOUNT_JOIN, CATEGORY_JOIN, COUNTS_IN_TOTALS, HAS_CORRECTION, LEFT_OUT_REASON, MERCHANT_JOIN, MINOR_DIGITS_FUNCTION, NEEDS_REVIEW, OPEN,
   POSSIBLE_DUPLICATES, TAG_NAMES,
@@ -141,4 +144,6 @@ export interface TransactionCounts {
   open: number;
-  /** Open, dated on or after the source's review start or found by a re-request, not a marked duplicate. */
+  /** Open, dated on or after the source's review start or found by a re-request, not a marked duplicate; or with a proposed correction. */
   needs_review: number;
+  /** Checked, with a proposed correction that waits for the owner. */
+  proposed_corrections: number;
 }
@@ -190,3 +195,3 @@ const fromValuesRow = <T extends ValuesRow>(row: T): Omit<T, 'reversal'> & { rev
 export interface TransactionChange {
-  /** `new`, `revised` or `unreadable`; later tasks add kinds. */
+  /** `new`, `revised`, `valued`, `unreadable` or `correction_proposed`; later tasks add kinds. */
   kind: string;
@@ -199,3 +204,3 @@ export interface TransactionChange {
 export interface CheckedRecord extends SourceMessage {
-  transaction: { id: string; seq: number; values: LoggedValues } | null;
+  transaction: { id: string; seq: number; values: LoggedValues; corrections: CorrectionHistory } | null;
   /** The last read found no facts and was logged. */
@@ -204,2 +209,12 @@ export interface CheckedRecord extends SourceMessage {
 
+/** Facts the latest read of a checked transaction gave instead of the stored ones; the owner decides. */
+export interface ProposedCorrection {
+  id: string;
+  /** When it was proposed, epoch milliseconds. */
+  at: number;
+  old_values: TransactionFacts & Valuation;
+  /** With the base amount that these facts have by now. */
+  new_values: TransactionFacts & Valuation;
+}
+
 export interface LedgerTransaction extends TransactionFacts {
@@ -235,2 +250,4 @@ export interface LedgerTransaction extends TransactionFacts {
   balance_mismatch: boolean;
+  /** The proposed correction that waits for the owner, only on a checked one. */
+  correction: ProposedCorrection | null;
   /** The bank message, when asked for. */
@@ -264,2 +281,21 @@ interface SourceRow {
 
+/** The columns of a proposal `k` that hold its facts. */
+const STATED_FACTS = `k.amount, k.currency, k.direction, k.date, k.occurred_at, k.account_identifier, k.merchant_code, k.stated_base_amount`;
+
+/** The proposals `k` that still matter to a read: the pending one, and those rejected since the last one accepted. */
+const IN_FORCE = `k.decision IN ('pending', 'rejected') AND k.seq > COALESCE((
+  SELECT MAX(o.seq) FROM ledger_corrections o WHERE o.transaction_id = k.transaction_id AND o.decision = 'accepted'), 0)`;
+
+type CorrectionRow = StatedFacts & { transaction_id: string; id: string; decision: 'pending' | 'rejected' };
+
+/** The histories of the transactions that rows in force name. */
+function toHistories(rows: readonly CorrectionRow[]): Map<string, CorrectionHistory> {
+  const histories = new Map<string, CorrectionHistory>();
+  for (const { transaction_id: transaction, id, decision, ...facts } of rows) {
+    const { pending, rejected } = histories.get(transaction) ?? NO_CORRECTIONS;
+    histories.set(transaction, decision === 'pending' ? { pending: { ...facts, id }, rejected } : { pending, rejected: [...rejected, facts] });
+  }
+  return histories;
+}
+
 const SETTINGS_COLUMNS = 'base_currency, timezone, revision';
@@ -1291,2 +1327,8 @@ export class LedgerStore {
   checkedRecords(owner: string, source: SourceRef): CheckedRecord[] {
+    const number = this.sourceNumber(owner, source);
+    const corrections = toHistories(this.database.prepare(`
+      SELECT k.transaction_id, k.id, k.decision, ${STATED_FACTS}
+      FROM ledger_transactions t JOIN ledger_corrections k ON k.transaction_id = t.id
+      WHERE t.owner = ? AND t.source = ? AND ${IN_FORCE} ORDER BY k.seq
+    `).all(owner, number) as CorrectionRow[]);
     const rows = this.database.prepare(`
@@ -1298,3 +1340,3 @@ export class LedgerStore {
       WHERE m.source = ? ORDER BY m.created_at_ms, m.id
-    `).all(this.sourceNumber(owner, source)) as Array<ValuesRow & {
+    `).all(number) as Array<ValuesRow & {
       id: string; createdAtMs: number; text: string; imported: number; unreadable: number;
@@ -1306,3 +1348,5 @@ export class LedgerStore {
       unreadable: unreadable === 1,
-      transaction: transaction_id === null ? null : { id: transaction_id, seq, values: fromValuesRow(values) },
+      transaction: transaction_id === null ? null : {
+        id: transaction_id, seq, values: fromValuesRow(values), corrections: corrections.get(transaction_id) ?? NO_CORRECTIONS,
+      },
     }));
@@ -1323,2 +1367,13 @@ export class LedgerStore {
 
+  /**
+   * What a read of a checked transaction does to its proposal, with the values
+   * to show and log for a new one. `read` is `null` when no template reads the message.
+   */
+  correctionOf(
+    owner: string, before: LoggedValues, read: MessageRead | null, base: string, corrections: CorrectionHistory,
+  ): { ended: 'replaced' | 'withdrawn' | null; proposed: { facts: StatedFacts; values: LoggedValues } | null } {
+    const { ended, proposed } = correctionStep(storedFacts(before, base), read && readFactsOf(read, base), corrections);
+    return { ended, proposed: proposed && { facts: proposed, values: { ...before, ...this.valuedFacts(owner, proposed, base) } } };
+  }
+
   /** What a new transaction of a read holds, with the state that the owner's merchants give it. */
@@ -1360,3 +1415,4 @@ export class LedgerStore {
       SELECT COUNT(*) FILTER (WHERE ${OPEN}) AS open,
-             COUNT(*) FILTER (WHERE ${NEEDS_REVIEW}) AS needs_review
+             COUNT(*) FILTER (WHERE ${NEEDS_REVIEW}) AS needs_review,
+             COUNT(*) FILTER (WHERE ${HAS_CORRECTION}) AS proposed_corrections
       FROM ledger_transactions t
@@ -1461,3 +1517,3 @@ export class LedgerStore {
       'needs_review' | 'counts_in_totals' | 'reversal' | 'refunded' | 'possible_duplicates' | 'balance_mismatch' | 'account' | 'card' | 'changes'
-      | 'suggested_categories' | 'tags'
+      | 'suggested_categories' | 'tags' | 'correction'
     > & {
@@ -1472,2 +1528,3 @@ export class LedgerStore {
     const log = changes ? this.changesOf(page.map((row) => row.id)) : undefined;
+    const corrections = this.pendingCorrections(owner, page);
     return {
@@ -1485,2 +1542,3 @@ export class LedgerStore {
         tags: JSON.parse(row.tags) as string[],
+        correction: corrections.get(row.id) ?? null,
         changes: log?.get(row.id) ?? [],
@@ -1563,2 +1621,28 @@ export class LedgerStore {
 
+  /** The pending proposals of listed transactions, with both sets of facts. */
+  private pendingCorrections(
+    owner: string, rows: ReadonlyArray<TransactionFacts & Valuation & { id: string }>,
+  ): Map<string, ProposedCorrection> {
+    const found = this.prepared(`
+      SELECT transaction_id, id, proposed_at, ${STATED_FACTS} FROM ledger_corrections k
+      WHERE k.transaction_id IN (SELECT value FROM json_each(?)) AND k.decision = 'pending'
+    `).all(JSON.stringify(rows.map(({ id }) => id))) as Array<StatedFacts & { transaction_id: string; id: string; proposed_at: number }>;
+    if (found.length === 0) return new Map();
+    const base = this.requireSettings(owner).base_currency;
+    const byId = new Map(rows.map((row) => [row.id, row]));
+    return new Map(found.map(({ transaction_id: transaction, id, proposed_at: at, ...facts }) => {
+      const { amount, currency, direction, date, occurred_at, account_identifier, merchant_code, base_amount, fx_rate } = byId.get(transaction)!;
+      return [transaction, {
+        id, at,
+        old_values: { amount, currency, direction, date, occurred_at, account_identifier, merchant_code, base_amount, fx_rate },
+        new_values: this.valuedFacts(owner, facts, base),
+      }];
+    }));
+  }
+
+  /** Stated facts with the base amount they have at the rates stored now. */
+  private valuedFacts(owner: string, { stated_base_amount: stated, ...facts }: StatedFacts, base: string): TransactionFacts & Valuation {
+    return { ...facts, ...valueOf(facts, { amount: stated, currency: base, balance: null }, base, this.storedRate(owner, facts.date, facts.currency, base)) };
+  }
+
   private changesOf(ids: readonly string[]): Map<string, TransactionChange[]> {
@@ -1753,4 +1837,5 @@ export class LedgerStore {
         unreadable = 0;
-      } else if (unreadable === 0) {
-        this.logChange(owner, transactionId, 'unreadable', now, null, null);
+      } else {
+        this.applyReread(owner, transactionId, null, base, rules, now);
+        if (unreadable === 0) this.logChange(owner, transactionId, 'unreadable', now, null, null);
         unreadable = 1;
@@ -1783,7 +1868,8 @@ export class LedgerStore {
   /**
-   * Applies a successful new read of a message to its transaction. Facts and
-   * the base amount are replaced only by others, and never on a checked
-   * transaction; the classification follows the merchant code and the hint of the template.
+   * Applies a new read of a message to its transaction; `null` when no template
+   * reads it. Facts and the base amount are replaced only by others; the
+   * classification follows the merchant code and the hint of the template. On a
+   * checked transaction nothing is replaced: other facts become a proposal.
    */
-  private applyReread(owner: string, id: string, read: MessageRead, base: string, rules: MerchantRules, now: number): void {
+  private applyReread(owner: string, id: string, read: MessageRead | null, base: string, rules: MerchantRules, now: number): void {
     const before = fromValuesRow(this.prepared(`
@@ -1793,3 +1879,4 @@ export class LedgerStore {
     `).get(id) as ValuesRow);
-    if (before.state === 'checked') return;
+    if (before.state === 'checked') return this.applyCorrection(owner, id, before, read, base, now);
+    if (read === null) return;
     // What the message says about the account is no fact of the transaction: it is kept without a log entry.
@@ -1811,2 +1898,24 @@ export class LedgerStore {
 
+  /** Ends the pending proposal of a checked transaction, or makes a new one, as its latest read says. */
+  private applyCorrection(owner: string, id: string, before: LoggedValues, read: MessageRead | null, base: string, now: number): void {
+    const history = toHistories(this.prepared(`
+      SELECT k.transaction_id, k.id, k.decision, ${STATED_FACTS} FROM ledger_corrections k
+      WHERE k.transaction_id = ? AND ${IN_FORCE} ORDER BY k.seq
+    `).all(id) as CorrectionRow[]).get(id) ?? NO_CORRECTIONS;
+    const { ended, proposed } = this.correctionOf(owner, before, read, base, history);
+    if (ended) {
+      this.prepared('UPDATE ledger_corrections SET decision = ?, decided_at = ? WHERE id = ?').run(ended, now, history.pending!.id);
+    }
+    if (!proposed) return;
+    this.prepared(`
+      INSERT INTO ledger_corrections
+        (id, owner, transaction_id, proposed_at, amount, currency, direction, date, occurred_at, account_identifier, merchant_code,
+         stated_base_amount)
+      VALUES
+        (@id, @owner, @transaction, @now, @amount, @currency, @direction, @date, @occurred_at, @account_identifier, @merchant_code,
+         @stated_base_amount)
+    `).run({ ...proposed.facts, id: randomUUID(), owner, transaction: id, now });
+    this.logChange(owner, id, 'correction_proposed', now, before, proposed.values);
+  }
+
   /** The base amount of what a message says, at the stored rate of its day. */
--- a/packages/bank-mcp/src/ledger/schema.ts
+++ b/packages/bank-mcp/src/ledger/schema.ts
@@ -333,2 +333,32 @@ export const LEDGER_SCHEMA_STEPS: readonly SchemaStep[] = [
   },
+  {
+    // Step 12: proposed corrections of checked transactions. `seq` gives their
+    // order; one transaction has one pending proposal at most, so a decision is
+    // never older than that of a lower `seq`. `stated_base_amount` is what the
+    // message states in the base currency, NULL when the currency is that one.
+    step: 12,
+    sql: `
+      CREATE TABLE ledger_corrections (
+        seq INTEGER PRIMARY KEY AUTOINCREMENT,
+        id TEXT NOT NULL UNIQUE,                   -- random UUID
+        owner TEXT NOT NULL,
+        transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
+        proposed_at INTEGER NOT NULL,
+        amount INTEGER NOT NULL CHECK (amount >= 0),
+        currency TEXT NOT NULL,
+        direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
+        date TEXT NOT NULL,
+        occurred_at INTEGER NULL,
+        account_identifier TEXT NULL,
+        merchant_code TEXT NULL,
+        stated_base_amount INTEGER NULL,
+        decision TEXT NOT NULL DEFAULT 'pending'
+          CHECK (decision IN ('pending', 'accepted', 'rejected', 'replaced', 'withdrawn')),
+        decided_at INTEGER NULL,
+        CHECK ((decision = 'pending') = (decided_at IS NULL))
+      );
+      CREATE INDEX ledger_corrections_transaction ON ledger_corrections (transaction_id);
+      CREATE UNIQUE INDEX ledger_corrections_pending ON ledger_corrections (transaction_id) WHERE decision = 'pending';
+    `,
+  },
 ];
````

- [ ] **Step 5: Show the proposals in the effect of a template write**

````diff
--- a/packages/bank-mcp/src/ledger/template-check.ts
+++ b/packages/bank-mcp/src/ledger/template-check.ts
@@ -47,4 +47,4 @@ export interface TemplateEffect {
   newlyRead: { count: number; examples: Array<{ template: string; message: SourceMessage; values: LoggedValues }> };
-  /** All of them, by `seq`. */
-  changed: Array<{ seq: number; id: string; before: LoggedValues; after: LoggedValues }>;
+  /** All of them, by `seq`: open ones that take the new values, and checked ones that get them as a proposed correction. */
+  changed: Array<{ seq: number; id: string; kind: 'revised' | 'correction_proposed'; before: LoggedValues; after: LoggedValues }>;
   noLongerRead: number;
@@ -66,3 +66,4 @@ export function snapshotWrite(
     records.map((r) => [
-      r.id, r.createdAtMs, r.text, r.unreadable, r.transaction && [r.transaction.id, r.transaction.values],
+      r.id, r.createdAtMs, r.text, r.unreadable,
+      r.transaction && [r.transaction.id, r.transaction.values, r.transaction.corrections],
     ]),
@@ -166,3 +167,3 @@ export async function checkWrite(
 
-    if (unknown || !source || base === null || transaction?.values.state === 'checked') continue;
+    if (unknown || !source || base === null) continue;
     const [first] = reads;
@@ -178,2 +179,6 @@ export async function checkWrite(
       newly.set(first.template, examples.slice(0, EXAMPLES_PER_TEMPLATE));
+    } else if (transaction.values.state === 'checked') {
+      const { id: transactionId, seq, values, corrections } = transaction;
+      const { proposed } = store.correctionOf(owner, values, read, base, corrections);
+      if (proposed) changed.push({ seq, id: transactionId, kind: 'correction_proposed', before: values, after: proposed.values });
     } else if (!read) {
@@ -182,3 +187,3 @@ export async function checkWrite(
       const values = store.rereadValues(owner, transaction.values, read, base, rules);
-      if (values) changed.push({ seq: transaction.seq, id: transaction.id, before: transaction.values, after: values });
+      if (values) changed.push({ seq: transaction.seq, id: transaction.id, kind: 'revised', before: transaction.values, after: values });
     }
--- a/packages/bank-mcp/src/tools/manage-templates.ts
+++ b/packages/bank-mcp/src/tools/manage-templates.ts
@@ -87,3 +87,3 @@ const DESCRIPTION =
   'expense ledger has recorded for the chat, and a confirm_token. The effect shows overlaps with other active templates, newly read ' +
-  'messages and the transactions that would change. Repeat the call with that confirm_token, and without cursor, to save. ' +
+  'messages and the transactions that would change: open ones take the new values, checked ones keep theirs and get a proposed correction for the owner. Repeat the call with that confirm_token, and without cursor, to save. ' +
   'A write is refused with conflict when two active templates would read the same message, when a template of it fails to run, or when ' +
@@ -301,3 +301,3 @@ async function saveWrite<P extends Principal>(write: Write<P>, keys: WriteKeys):
 function outdated(revision: string): LedgerError {
-  return new LedgerError('conflict', 'The templates, the messages, the owner\'s merchants or the arguments are not those of this effect.', {
+  return new LedgerError('conflict', 'The templates, the messages, the transactions, the owner\'s merchants or the arguments are not those of this effect.', {
     action: 'Ask for the effect again, without confirm_token.',
@@ -343,3 +343,3 @@ function changedPage(
   effect: TemplateEffect, base: string | null, after: number, limit: number, fingerprint: string,
-): { count: number; items: Array<Record<string, unknown>>; next_cursor: string | null } {
+): { count: number; proposed_corrections: number; items: Array<Record<string, unknown>>; next_cursor: string | null } {
   const rest = effect.changed.filter(({ seq }) => seq > after);
@@ -348,4 +348,5 @@ function changedPage(
     count: effect.changed.length,
-    items: page.map(({ id, before, after: values }) => ({
-      id, old_values: toLoggedValues(before, base!), new_values: toLoggedValues(values, base!),
+    proposed_corrections: effect.changed.filter(({ kind }) => kind === 'correction_proposed').length,
+    items: page.map(({ id, kind, before, after: values }) => ({
+      id, kind, old_values: toLoggedValues(before, base!), new_values: toLoggedValues(values, base!),
     })),
````

- [ ] **Step 6: Show them in the row and in the status, and name them in the description of `classify_transactions`**

````diff
--- a/packages/bank-mcp/src/tools/classify-transactions.ts
+++ b/packages/bank-mcp/src/tools/classify-transactions.ts
@@ -20,3 +20,3 @@ const DESCRIPTION =
   'what an entry leaves out stays as it is. A row with reversal: true needs neither: its id alone checks it. Any number of transactions fits in one call, and either the whole call is stored or nothing of it. ' +
-  'Send only what the owner decided: an answered transaction becomes checked, no longer needs review, and never becomes open again. ' +
+  'Send only what the owner decided: an answered transaction becomes checked, no longer needs review unless it has a proposed correction, which no argument decides, and never becomes open again. ' +
   'The category "internal transfer" and the refunded mark leave a transaction out of income and spending; its amount stays. ' +
--- a/packages/bank-mcp/src/tools/ledger-status.ts
+++ b/packages/bank-mcp/src/tools/ledger-status.ts
@@ -9,3 +9,3 @@ const DESCRIPTION =
   'the base currency and owner timezone, and every source with its label, effective timezone, review start, revision, ' +
-  'last successful catch-up (last_caught_up_at) and the number of open transactions and of those that need review. ' +
+  'last successful catch-up (last_caught_up_at) and the number of open transactions, of those that need review and of checked ones with a proposed correction (proposed_corrections). ' +
   'It waits at most 15 seconds for LINE. When LINE cannot be read it answers from the stored ledger, and the source\'s last_error ' +
--- a/packages/bank-mcp/src/tools/list-transactions.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.ts
@@ -14,3 +14,3 @@ import type { BankToolDeps } from './deps';
 import { runTool, transactionsResult } from './envelope';
-import { toLoggedValues } from './logged-values';
+import { toFactValues, toLoggedValues } from './logged-values';
 import { PAGING_FIELDS } from './paging';
@@ -46,2 +46,4 @@ const DESCRIPTION =
   'possible_duplicates names other transactions that may be the same payment; ask the owner, nothing is decided. ' +
+  'correction is null, or the facts that the latest read of the bank message gave for a checked row instead of its own: old_values are stored and ' +
+  'count in every figure, new_values are only proposed. Such a row needs review whatever its date: show the owner both. ' +
   'include_changes adds the change log of each row, which explains a total that moved. ' +
@@ -82,3 +84,3 @@ function readCursor(value: unknown, query: string, order: (typeof ORDERS)[number
 function toRow(
-  { amount, currency, text, changes, base_amount: baseAmount, fx_rate: rate, ...row }: LedgerTransaction,
+  { amount, currency, text, changes, correction, base_amount: baseAmount, fx_rate: rate, ...row }: LedgerTransaction,
   base: string, withText: boolean, withChanges: boolean,
@@ -113,2 +115,8 @@ function toRow(
     possible_duplicates: row.possible_duplicates,
+    correction: correction && {
+      id: correction.id,
+      at: correction.at,
+      old_values: toFactValues(correction.old_values, base),
+      new_values: toFactValues(correction.new_values, base),
+    },
     ...(withChanges ? {
--- a/packages/bank-mcp/src/tools/logged-values.ts
+++ b/packages/bank-mcp/src/tools/logged-values.ts
@@ -1,12 +1,13 @@
+import type { TransactionFacts } from '../ledger/facts';
 import type { LoggedValues } from '../ledger/ledger-store';
 import { formatAmount, minorDigits, rateText } from '../ledger/money';
+import type { Valuation } from '../ledger/valuation';
 
-/** The values of a change log entry as the tools answer them: amounts and rate as decimal text. */
-export function toLoggedValues(values: LoggedValues | null, base: string): Record<string, unknown> | null {
-  if (values === null) return null;
-  const { base_amount: baseAmount = null, fx_rate: rate = null, reversal = false, ...rest } = values;
+/** Facts with their base amount as the tools answer them: amounts and rate as decimal text. */
+export function toFactValues(
+  { base_amount: baseAmount = null, fx_rate: rate = null, ...facts }: TransactionFacts & Partial<Valuation>, base: string,
+): Record<string, unknown> {
   return {
-    ...rest,
-    reversal,
-    amount: formatAmount(values.amount, minorDigits(values.currency)),
+    ...facts,
+    amount: formatAmount(facts.amount, minorDigits(facts.currency)),
     base_amount: baseAmount === null ? null : formatAmount(baseAmount, minorDigits(base)),
@@ -15 +16,6 @@ export function toLoggedValues(values: LoggedValues | null, base: string): Recor
 }
+
+/** The values of a change log entry as the tools answer them. */
+export function toLoggedValues(values: LoggedValues | null, base: string): Record<string, unknown> | null {
+  return values && { ...toFactValues(values, base), reversal: values.reversal ?? false };
+}
````

- [ ] **Step 7: Run the Verify command of 1.1 in `tasks.md`**

Expected: exit code 0, all tests pass.

- [ ] **Step 8: Commit**

```bash
git add packages/bank-mcp/src tests/smoke/mock-line-smoke.test.ts openspec/changes/propose-corrections/tasks.md
git commit -m "feat(bank-mcp): propose a correction when a checked transaction's facts change"
```

## Task 2.1: Documents

**Files:**
- Modify: `list_transactions.md`, `ledger_status.md`, `manage_templates.md` and `classify_transactions.md` in `packages/bank-mcp/docs/guide/tools/`, `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `README.md`, `docs/ARCHITECTURE.md`

**Interfaces**

- Consumes: the field names of 1.1: `correction`, `old_values`, `new_values`, `proposed_corrections`, `kind`, `correction_proposed`.

- [ ] **Step 1: Update the guides and documents**

````diff
--- a/README.md
+++ b/README.md
@@ -76,2 +76,3 @@ ledger feature:
-   then `checked` and off the review list, and no later message or template changes it. Internal transfers, reversals and refunded
-   transactions are left out of income and spending (`counts_in_totals: false`).
+   then `checked` and off the review list, and no later message or template changes it: when its bank message later
+   gives other facts, they are only proposed (`correction`) and it is on the review list again. Internal transfers,
+   reversals and refunded transactions are left out of income and spending (`counts_in_totals: false`).
--- a/docs/ARCHITECTURE.md
+++ b/docs/ARCHITECTURE.md
@@ -68 +68 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-  - `ledger_status` — refreshes all sources, then answers the owner's settings and sources with the last catch-up and the open and needs-review counts, or the structured error `setup_required` with an `action` before the first source.
+  - `ledger_status` — refreshes all sources, then answers the owner's settings and sources with the last catch-up and the open, needs-review and proposed-correction counts, or the structured error `setup_required` with an `action` before the first source.
@@ -78 +78 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-  - **Compare** — `compare.ts` (`compareMessages`, pure) decides what to read: new messages, and recorded ones whose text or time changed. When a fetched message replaced exactly one imported one with the same text and minute, it takes over the record and the transaction keeps its id; in other cases of a new message next to a gone one, their records share a `duplicate_group`, from which `list_transactions` derives `possible_duplicates`. A re-read, after a changed message or a changed template set, replaces the facts of an open transaction and logs `revised` in `ledger_changes`; one that no template reads logs `unreadable` and keeps the facts. Every refresh reads all cached messages of the chat, so its cost grows with them: about 17 ms for 1,000, 121 ms for 10,000 and 626 ms for 50,000 messages with nothing new, during which the event loop is blocked.
+  - **Compare** — `compare.ts` (`compareMessages`, pure) decides what to read: new messages, and recorded ones whose text or time changed. When a fetched message replaced exactly one imported one with the same text and minute, it takes over the record and the transaction keeps its id; in other cases of a new message next to a gone one, their records share a `duplicate_group`, from which `list_transactions` derives `possible_duplicates`. A re-read, after a changed message or a changed template set, replaces the facts of an open transaction and logs `revised` in `ledger_changes`; one that no template reads logs `unreadable` and keeps the facts. On a checked transaction it only proposes (Corrections, below). Every refresh reads all cached messages of the chat, so its cost grows with them: about 17 ms for 1,000, 121 ms for 10,000 and 626 ms for 50,000 messages with nothing new, during which the event loop is blocked.
@@ -85 +85,2 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-  - **Answers** — `answers.ts` (the shape and checks of `answers`) and `LedgerStore.classify`, the only code that sets the state `checked`; a re-read skips a checked transaction, and nothing leads out of the state. The revision `ledger_owners.classification_revision` (schema step 9) rises with each call that changed something. `ledger_classification_trace` gets one entry per classification set or changed (`traceClassification`), with the names of that moment and in the same transaction; no code reads it, and an answer writes nothing to `ledger_changes`.
+  - **Answers** — `answers.ts` (the shape and checks of `answers`) and `LedgerStore.classify`, the only code that sets the state `checked`; a re-read changes nothing on a checked transaction and can only propose a correction, and nothing leads out of the state. The revision `ledger_owners.classification_revision` (schema step 9) rises with each call that changed something. `ledger_classification_trace` gets one entry per classification set or changed (`traceClassification`), with the names of that moment and in the same transaction; no code reads it, and an answer writes nothing to `ledger_changes`.
+  - **Corrections** — `corrections.ts` (pure) and `LedgerStore`: the table `ledger_corrections` (schema step 12) holds the facts proposed for checked transactions, each under its own id with its decision (`pending`, `accepted`, `rejected`, `replaced`, `withdrawn`); a partial unique index allows one pending proposal per transaction. `correctionStep` is the one rule from the stored facts, a new read and the proposals in force to what happens: propose, replace, withdraw or keep. A refresh applies it in its write and the effect of a template write shows it, both through `LedgerStore.correctionOf`. Compared are the facts and, for a transaction in another currency, the base amount the message states; a stored base amount without a rate is a stated one. The base amount of a proposal is derived from the stored rates when it is shown. In force are the pending proposal and the rejections after the last accepted one, by `seq`; they are part of the confirm token of a template write. A new proposal logs `correction_proposed`; a replaced or withdrawn one is seen in the table only. No code sets `accepted` or `rejected` yet.
@@ -87 +88 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-  - **Filter set and lists** — `filter.ts` declares the filter set and checks a filter argument, `period.ts` cuts the presets in the owner's timezone (weeks run Saturday to Friday), `filter-sql.ts` holds the SQL conditions, among them the one definition of "open", "needs review" (which includes what a re-request found) and `counts_in_totals`. `LedgerStore.resolveFilter` answers every unknown name with `not_found`. `cursor.ts` makes the opaque cursor of every list: the position after the last row plus a fingerprint of the query, nothing stored. Tagging and figures reuse the same filter set.
+  - **Filter set and lists** — `filter.ts` declares the filter set and checks a filter argument, `period.ts` cuts the presets in the owner's timezone (weeks run Saturday to Friday), `filter-sql.ts` holds the SQL conditions, among them the one definition of "open", "needs review" (which includes what a re-request found and every pending correction) and `counts_in_totals`. `LedgerStore.resolveFilter` answers every unknown name with `not_found`. `cursor.ts` makes the opaque cursor of every list: the position after the last row plus a fingerprint of the query, nothing stored. Tagging and figures reuse the same filter set.
@@ -146 +147 @@ The composed server suppresses both product packages' own overviews (`includeOve
-- The **expense ledger is owner-scoped**: every `ledger_owners` / `ledger_sources` / `ledger_idempotency` / `ledger_messages` / `ledger_transactions` / `ledger_changes` / `ledger_accounts` / `ledger_categories` / `ledger_tags` / `ledger_transaction_tags` / `ledger_merchants` / `ledger_merchant_patterns` / `ledger_merchant_categories` / `ledger_classification_trace` / `ledger_fx_rates` / `ledger_found_messages` row is keyed by the principal's subject and another owner's source, account, card, category, tag, merchant or transaction is answered exactly like an unknown one (`not_found`). Its tables live in the same `bank/bank.db` file as the legacy `categories` table, created by ordered additive steps (`ledger_schema_steps`, never `PRAGMA user_version`), and the legacy table and LINE cache schema are untouched. Two owners may register the same chat MID; each sees only their own row and idempotency keys are per owner.
+- The **expense ledger is owner-scoped**: every `ledger_owners` / `ledger_sources` / `ledger_idempotency` / `ledger_messages` / `ledger_transactions` / `ledger_changes` / `ledger_accounts` / `ledger_categories` / `ledger_tags` / `ledger_transaction_tags` / `ledger_merchants` / `ledger_merchant_patterns` / `ledger_merchant_categories` / `ledger_classification_trace` / `ledger_corrections` / `ledger_fx_rates` / `ledger_found_messages` row is keyed by the principal's subject and another owner's source, account, card, category, tag, merchant or transaction is answered exactly like an unknown one (`not_found`). Its tables live in the same `bank/bank.db` file as the legacy `categories` table, created by ordered additive steps (`ledger_schema_steps`, never `PRAGMA user_version`), and the legacy table and LINE cache schema are untouched. Two owners may register the same chat MID; each sees only their own row and idempotency keys are per owner.
--- a/packages/bank-mcp/docs/guide/overview.md
+++ b/packages/bank-mcp/docs/guide/overview.md
@@ -17 +17 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
-| Daily report | `list_transactions` with `needs_review` in `filter` and `include_summary`, every page → ask about the rows without a category → `manage_merchants` for what holds for a whole merchant, then read the list again → `classify_transactions` once (`answers`, and `acknowledge` with the `ack_token` of each page shown) → `list_transactions` for the same days |
+| Daily report | `list_transactions` with `needs_review` in `filter` and `include_summary`, every page → ask about the rows without a category, and show both sets of facts of a row with a `correction` → `manage_merchants` for what holds for a whole merchant, then read the list again → `classify_transactions` once (`answers`, and `acknowledge` with the `ack_token` of each page shown) → `list_transactions` for the same days |
@@ -26 +26 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
-- **Only the owner checks a transaction:** `classify_transactions` stores the owner's category or refunded mark, or accepts the automatic categories of the pages the owner saw (`acknowledge`), and makes these transactions `checked`; no later message or template changes it, only a missing base amount is still filled in. An `internal transfer`, a reversal and a refunded transaction are left out of income and spending (`counts_in_totals: false`).
+- **Only the owner checks a transaction:** `classify_transactions` stores the owner's category or refunded mark, or accepts the automatic categories of the pages the owner saw (`acknowledge`), and makes these transactions `checked`; no later message or template changes it, only a missing base amount is still filled in. Other facts from a later read are only proposed: the row needs review again, with both sets in `correction`, and every figure keeps the stored ones. An `internal transfer`, a reversal and a refunded transaction are left out of income and spending (`counts_in_totals: false`).
--- a/packages/bank-mcp/docs/guide/tools/classify_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/classify_transactions.md
@@ -3 +3 @@
-**When to use:** To store what the owner decided about transactions: the category of each, and whether a purchase was refunded in full or its charge cancelled. An answered transaction is `checked`: it no longer needs review, and no later message or template changes it; another answer of the owner changes its category or mark; only a missing base amount is still filled in. Send only answers the owner gave, never a guess. Also to accept, in one step, the automatic categories on the pages the owner saw ([Acknowledging](#acknowledging)), and to put tags, such as a trip, on transactions or take them off, by id or by filter.
+**When to use:** To store what the owner decided about transactions: the category of each, and whether a purchase was refunded in full or its charge cancelled. An answered transaction is `checked`: it no longer needs review, and no later message or template changes it; another answer of the owner changes its category or mark; only a missing base amount is still filled in. When its bank message later gives other facts, they are proposed as the `correction` of the row in `list_transactions`, and it needs review again; this tool does not decide a correction. Send only answers the owner gave, never a guess. Also to accept, in one step, the automatic categories on the pages the owner saw ([Acknowledging](#acknowledging)), and to put tags, such as a trip, on transactions or take them off, by id or by filter.
@@ -70,0 +71 @@ An entry of `answers`:
+- A checked row with a `correction` on a page is not touched by its token: the proposal stays, and one that appears later does not make the token stale.
--- a/packages/bank-mcp/docs/guide/tools/ledger_status.md
+++ b/packages/bank-mcp/docs/guide/tools/ledger_status.md
@@ -30 +30 @@
-      "transactions": { "open": 12, "needs_review": 9 }
+      "transactions": { "open": 12, "needs_review": 9, "proposed_corrections": 1 }
@@ -40,2 +40,3 @@
-- `transactions.open` counts the transactions the owner has not checked. `transactions.needs_review` counts those of them that are dated on or after `review_from`, or found by `request_range`, and are not marked as a duplicate.
-- A message that changed in LINE, and every recorded message after a change of the chat's templates or aliases, is read again, so the facts of an open transaction can change; `list_transactions` with `changed_since` and `include_changes` shows which and how.
+- `transactions.open` counts the transactions the owner has not checked. `transactions.needs_review` counts those of them that are dated on or after `review_from`, or found by `request_range`, and are not marked as a duplicate, and also every checked transaction with a proposed correction.
+- `transactions.proposed_corrections` counts the checked transactions whose message now gives other facts. `list_transactions` with `needs_review: true`, `state: "checked"` and the source shows both sets of facts.
+- A message that changed in LINE, and every recorded message after a change of the chat's templates or aliases, is read again, so the facts of an open transaction can change, and a checked one can get a proposed correction; `list_transactions` with `changed_since` and `include_changes` shows which and how.
--- a/packages/bank-mcp/docs/guide/tools/list_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/list_transactions.md
@@ -34 +34 @@ All are optional. Without any, the answer is the first page of every transaction
-| `needs_review` | `true`: open, dated on or after the source's `review_from` or found by `request_range`, and not a marked duplicate. `false`: all others. `state: "open"` also returns the older ones. |
+| `needs_review` | `true`: open, dated on or after the source's `review_from` or found by `request_range`, and not a marked duplicate; and every checked row with a `correction`, whatever its date. `false`: all others. `state: "open"` also returns the older ones. |
@@ -81 +81,2 @@ A transaction with a known time belongs to the day of that time in the owner tim
-      "possible_duplicates": []
+      "possible_duplicates": [],
+      "correction": null
@@ -98,0 +100 @@ A transaction with a known time belongs to the day of that time in the owner tim
+- `correction` is `null`, or facts proposed for a checked row. See [Proposed corrections](#proposed-corrections).
@@ -110,0 +113,19 @@ A transaction with a known time belongs to the day of that time in the owner tim
+## Proposed corrections
+
+The facts of a checked transaction never change by themselves. When its bank message, the chat's templates or LINE's copy of an imported message now gives other facts, the row keeps its own, every figure keeps counting them, and the row carries the others as `correction`:
+
+```json
+"correction": {
+  "id": "2d6c0f0e-8a51-4d0e-9d0a-6a1f0f0c7b11",
+  "at": 1780729560000,
+  "old_values": { "amount": "1234.50", "currency": "THB", "direction": "out", "date": "2026-06-05", "occurred_at": 1780643100000, "account_identifier": "x1234", "merchant_code": "7-11 BANGKOK", "base_amount": "1234.50", "rate": null },
+  "new_values": { "amount": "1243.50", "currency": "THB", "direction": "out", "date": "2026-06-05", "occurred_at": 1780643100000, "account_identifier": "x1234", "merchant_code": "7-11 BANGKOK", "base_amount": "1243.50", "rate": null }
+}
+```
+
+- `old_values` are the facts of the row, `new_values` the proposed ones. `base_amount` and `rate` of `new_values` are what the proposed facts are worth now, `null` while their rate is not known. `at` is when they were proposed, epoch milliseconds.
+- Such a row is `checked` and has `needs_review: true`, also when it is dated before `review_from`. `filter: { "needs_review": true, "state": "checked" }` lists exactly these rows.
+- Show the owner both sets. Nothing accepts or rejects a proposal yet: it waits on the list, and neither an answer nor an `ack_token` decides it.
+- The latest read counts. Other facts replace the proposal under a new `id`. It goes away when the message gives the stored facts again or when no template reads it any more; a template that failed to run leaves it.
+- A changed `reversal` hint, merchant or category is never proposed.
+
@@ -171,0 +193 @@ The example is shortened: the values are `amount`, `currency`, `direction`, `dat
+| `correction_proposed` | The bank message or the chat's templates gave other facts for a checked transaction. The transaction kept the old ones; the new ones were only proposed. | old and new |
--- a/packages/bank-mcp/docs/guide/tools/manage_templates.md
+++ b/packages/bank-mcp/docs/guide/tools/manage_templates.md
@@ -41 +41 @@ Every answer is structured: a result, or `error` with a `code`, a `message` and
-    "changed_transactions": { "count": 0, "items": [], "next_cursor": null },
+    "changed_transactions": { "count": 0, "proposed_corrections": 0, "items": [], "next_cursor": null },
@@ -62,2 +62,2 @@ The effect is worked out from every message your own expense ledger has recorded
-- `changed_transactions`: open transactions whose facts, reversal mark, base amount or rate would change, with old and new values, in ingest order; `state` is the one the merchants give. Follow `next_cursor` by repeating the first call with `cursor`; those pages carry no token. `base_amount: null` can mean that the ledger has not fetched the rate yet. Checked transactions are not changed.
-- `no_longer_read`: transactions whose message no template would read any more. They keep their facts.
+- `changed_transactions`: transactions that the write would change or propose to correct, with old and new values, in ingest order. `kind` is `revised` for an open transaction whose facts, reversal mark, base amount or rate would change; its `state` is the one the merchants give. It is `correction_proposed` for a checked transaction whose message would give other facts: it keeps its own, and the new ones wait for the owner as its `correction` in `list_transactions`. `count` is the number of both, `proposed_corrections` that of the checked ones. Facts that are already proposed, or that the owner rejected, are not listed. Follow `next_cursor` by repeating the first call with `cursor`; those pages carry no token. `base_amount: null` can mean that the ledger has not fetched the rate yet.
+- `no_longer_read`: open transactions whose message no template would read any more. They keep their facts, and so does a checked one, which is not counted and loses a proposed correction.
@@ -72 +72 @@ The answer is `conflict`, nothing is saved, and `details.current_revision` names
-- `effect_outdated`: the templates, the recorded messages, the transactions, the merchants or the arguments are not those of the effect. Ask for the effect again.
+- `effect_outdated`: the templates, the recorded messages, the transactions, their proposed corrections, the merchants or the arguments are not those of the effect. Ask for the effect again.
--- a/packages/server/docs/guide/overview.md
+++ b/packages/server/docs/guide/overview.md
@@ -18 +18 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
-| Daily report | `list_transactions` with `needs_review` in `filter` and `include_summary`, every page → ask about the rows without a category → `manage_merchants` for what holds for a whole merchant, then read the list again → `classify_transactions` once (`answers`, and `acknowledge` with the `ack_token` of each page shown) → `list_transactions` for the same days |
+| Daily report | `list_transactions` with `needs_review` in `filter` and `include_summary`, every page → ask about the rows without a category, and show both sets of facts of a row with a `correction` → `manage_merchants` for what holds for a whole merchant, then read the list again → `classify_transactions` once (`answers`, and `acknowledge` with the `ack_token` of each page shown) → `list_transactions` for the same days |
@@ -28 +28 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
-- **Only the owner checks a transaction:** `classify_transactions` stores the owner's category or refunded mark, or accepts the automatic categories of the pages the owner saw (`acknowledge`), and makes these transactions `checked`; no later message or template changes it, only a missing base amount is still filled in. An `internal transfer`, a reversal and a refunded transaction are left out of income and spending (`counts_in_totals: false`).
+- **Only the owner checks a transaction:** `classify_transactions` stores the owner's category or refunded mark, or accepts the automatic categories of the pages the owner saw (`acknowledge`), and makes these transactions `checked`; no later message or template changes it, only a missing base amount is still filled in. Other facts from a later read are only proposed: the row needs review again, with both sets in `correction`, and every figure keeps the stored ones. An `internal transfer`, a reversal and a refunded transaction are left out of income and spending (`counts_in_totals: false`).
````

- [ ] **Step 2: Run the Verify command of 2.1 in `tasks.md`**

Expected: exit code 0.

- [ ] **Step 3: Commit**

```bash
git add packages/bank-mcp/docs packages/server/docs README.md docs/ARCHITECTURE.md openspec/changes/propose-corrections/tasks.md
git commit -m "docs(bank-mcp): describe proposed corrections"
```

## Task 2.2: Gate and handoff

- [ ] **Step 1:** `git status --porcelain` prints nothing. Run `./verify task-end` with a timeout of at least 320 s. Expected: exit code 0.
- [ ] **Step 2:** Rewrite `handoff.md` in this folder by `openspec/templates/handoff.md`: the gate's result, `git diff --shortstat origin/main...HEAD -- . ':!openspec'` against the estimate of the task (about 1,200 lines, 14 files), an entry "Changed existing assertions" with those listed above, and for #197: the table, `correctionOf` and the rule for rejections in force.
- [ ] **Step 3:** Commit the file, run the Verify command of 2.2, tick 2.2, commit (`docs(bank-mcp): record the gate result of the proposed corrections`) and run `./verify task-end` again before the push.
