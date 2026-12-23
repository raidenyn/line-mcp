Planning: detailed

# Value transactions in the base currency: Implementation Plan

> **For agentic workers:** the apply phase of `openspec/schemas/superspec/schema.yaml` runs this plan, with
> superpowers:test-driven-development per task and `Execution: direct`. Tick the boxes of `tasks.md`; the steps here are its micro-steps.

**Goal:** Every stored transaction has an amount in the owner's base currency at a stored rate, or is reported as unvalued and valued when the rate arrives.

**Architecture:** The refresh reads messages, asks the provider for the missing rates within a time limit, and publishes rates,
values and facts in one transaction. Pure functions decide the value and the balance cross-check. The list reads the values
back and adds the unvalued remainder of the whole filter.

**Tech Stack:** TypeScript (CommonJS), better-sqlite3, zod, vitest.

**Spec:** `specs/expense-ledger/spec.md` and `design.md` in this folder. `design.md` holds the exact rules; read it first.

## Global Constraints

- Nothing reachable from `packages/bank-mcp/src/ledger/` imports `@raidenyn/line-client`; `ledger/` does not import `fx-rates.ts` either, it gets the lookup as a dependency.
- Schema steps 1 to 3 are not edited; step 4 is additive.
- All changes of a refresh are one database transaction. Nothing is awaited inside it.
- No test uses the network. No new dependency. `applyBalanceDiffs`, `get_transactions` and `summarize_transactions` stay as they are.
- A checked transaction changes only by late valuation. A balance is never an amount.
- Existing tests change only where the old requirement is pinned: the step lists in `ledger-store.test.ts`, the `new` values in
  `refresh.test.ts`, the exact answer and log values in `list-transactions.test.ts`. Test setups gain `rates`. Every other existing test passes as it is.
- Commits: Conventional Commits, lines of at most 100 characters, with the attribution line of the session. Run `./verify` after each task.

## Review Focus

- A provider that ignores its abort signal and never answers: the refresh still ends (1.1).
- The same missing pair is needed by a new message, a re-read and a stored row: one lookup (1.3).
- A re-read that gives the same facts on an unvalued row while its rate arrives: `valued`, and no `revised` (1.3).
- Two messages of an account in one refresh: the second is compared with the first (1.4).
- `transaction_ids` narrows the unvalued remainder like the rows (2.1).

## Order and intermediate states

1.1 → 1.2 → 1.3 → 1.4 → 2.1 → 3.1 → 3.2. After 1.1 the helpers exist unused. After 1.2 the refresh reads account figures and
ignores them. After 1.3 rows are valued in the database, the change log shows it, the balance columns exist but stay empty.
After 1.4 the cross-check works. After 2.1 the list shows everything.

---

### Task 1.1: Conversion helpers and the bounded lookup

**Files:** Modify `packages/bank-mcp/src/ledger/money.ts`, `src/fx-rates.ts`; create `src/ledger/rates.ts`; test `ledger/money.test.ts`, `ledger/rates.test.ts` (new), `fx-rates.test.ts`.

**Interfaces — produces:**
- `money.ts`: `readDecimal(captured: string): string | null`, `rateText(rate: number): string`,
  `convertAmount(amount: number, fromDigits: number, rate: number, toDigits: number): number | null`; `formatAmount` accepts `number | bigint`
- `fx-rates.ts`: `getHistoricalRate(date: string, from: string, to: string, signal?: AbortSignal): Promise<number | null>`
- `rates.ts`:
  - `type RateLookup = (date: string, from: string, to: string, signal: AbortSignal) => Promise<number | null>`
  - `interface RateKey { date: string; currency: string }`, `interface RateAnswer extends RateKey { rate: number | null }`
  - `const LOOKUP_TIMEOUT_MS = 5_000`, `LOOKUP_START_MS = 10_000`, `LOOKUPS_AT_ONCE = 5`
  - `askRates(lookup: RateLookup, base: string, keys: readonly RateKey[]): Promise<RateAnswer[]>`

- [ ] **Step 1: Tests.**
  - `convertAmount`: `(1000, 2, 33.835, 2)` → 33835; `(1000, 0, 0.21164, 2)` → 21164; `(100, 2, 1.005, 2)` → 101; `(1234, 3, 110.5, 2)` → 13636;
    `(100, 2, 1e-7, 2)` → 0; `(10_000_000_000, 2, 1e-7, 2)` → 1000; `(0, 2, 33.8, 2)` → 0; `(Number.MAX_SAFE_INTEGER, 2, 2, 2)` → null.
  - `rateText`: 33.835 → `33.835`; 34 → `34`; 1e-7 → `0.0000001`; 1.25e-7 → `0.000000125`; 1e21 → `1000000000000000000000`.
  - `readDecimal`: `'1,234.50'` → `1234.50`; `' −20 '` → `-20`; `'.5'` → `0.5`; `'+7.'` → `7`; `'N/A'` → null; `''` → null.
  - `formatAmount(123450n, 2)` → `1234.50`.
  - `getHistoricalRate` with a signal calls `fetch` with `(url, { signal })`; the existing one-argument assertion stays untouched.
  - `rates.test.ts`, with `vi.useFakeTimers()`:

| Test | Expect |
|---|---|
| asks for each pair and keeps the order of the keys | answers `{ date, currency, rate }`; the lookup got `(date, currency, 'THB', signal)` |
| counts a rejection, 0, a negative number, `NaN` and `Infinity` as no rate | `rate: null` each |
| ends a lookup that ignores its signal after five seconds | pending at 4,999 ms, `rate: null` at 5,000 ms, and its signal is aborted |
| never runs more than five at a time | 7 keys: 5 calls at first, the sixth when one ends |
| starts none once ten seconds have passed | 12 keys that never answer: 10 calls and 10 answers, done at 10,000 ms |
| leaves no timer behind | `vi.getTimerCount()` is 0 after a normal answer |

- [ ] **Step 2:** `pnpm exec vitest run` on the three files fails: the functions do not exist.
- [ ] **Step 3: Implement.** `convertAmount` and `rateText` share one private reader of `String(rate)`: `[mantissa, exponent = '0']` split at `e`,
  units = the mantissa's digits as `BigInt`, scale = its fraction length − exponent (a negative scale multiplies the units instead). The conversion is
  `(2n * n + d) / (2n * d)` with `n = amount * units * 10^toDigits` and `d = 10^(scale + fromDigits)`. `getHistoricalRate` calls `fetch(url)` when there is no
  signal. `askRates` runs five loops over one shared index; each lookup races with a `setTimeout` that aborts its `AbortController`, cleared in a `finally`;
  time is `Date.now()`. A rejection after the time limit must not become an unhandled one.
- [ ] **Step 4:** the `Verify` command of 1.1 passes, then `./verify`.
- [ ] **Step 5: Commit** `feat(bank-mcp): add exact currency conversion and a bounded rate lookup`

---

### Task 1.2: Account figures and the pure rules

**Files:** Modify `ledger/facts.ts`, `ledger/refresh.ts`, `ledger/ledger-store.ts` (the outcome type only); create `ledger/valuation.ts`; test `ledger/facts.test.ts` (new), `ledger/valuation.test.ts` (new).

**Interfaces**
- Consumes: `convertAmount`, `readDecimal`, `parseAmount`, `minorDigits`.
- Produces:
  - `facts.ts`: `interface AccountFigures { amount: number | null; currency: string | null; balance: string | null }`,
    `interface MessageRead { facts: TransactionFacts; account: AccountFigures }`, `readFacts(…same arguments): MessageRead | null`
  - `IngestOutcome.result: MessageRead | null | 'failed'`; `writeOutcome` uses `result.facts` and ignores `account` for now
  - `valuation.ts`:
    - `interface Valuation { base_amount: number | null; fx_rate: number | null }`
    - `needsRate(facts: Pick<TransactionFacts, 'currency'>, account: AccountFigures | null, base: string): boolean`: true when neither the own nor the stated amount is in the base currency
    - `valueOf(facts: Pick<TransactionFacts, 'amount' | 'currency'>, account: AccountFigures | null, base: string, rate: number | null): Valuation`
    - `interface AccountEntry { at: number; date: string; amount: number; currency: string; balance: string | null; balance_currency: string | null }` (`at` is the message time)
    - `balanceDisagrees(entry: AccountEntry, value: Valuation, earlier: readonly AccountEntry[], base: string): boolean`; the account identifier and the duplicate flag of point 1 are the caller's (1.4)

- [ ] **Step 1: Tests.**
  - `facts.test.ts` calls `readFacts` with a hand-made `TemplateMatch`: `amount '352.00'`, `currency 'บาท'` with an alias, `balance '10,000.00'` →
    `{ amount: 35200, currency: 'THB', balance: '10000.00' }`; `amount '-352'` with `currency 'thb'` → 35200 and `THB`; `amount` without `currency` →
    `{ amount: null, currency: null, balance: null }`; `currency` alone → its code and `amount: null`; `amount 'N/A'` → null. The facts equal those of a match without the three captures.
  - `valueOf`, base THB: 10000 THB with rate 5 → `{ 10000, null }`; 1000 USD with stated 35200 THB and rate 33.835 → `{ 35200, null }`; 1000 USD with stated 900 EUR
    and rate 33.835 → `{ 33835, 33.835 }`; 1000 USD, no account, no rate → `{ null, null }`; an amount that converts above the safe limit → `{ null, null }`.
  - `balanceDisagrees`, base THB. Base case: `earlier = [e(2, 100_00 THB, '10000.00'), e(1, 50_00 THB, '10100.00')]` (the step 100.00 proves THB), the entry is 10 USD at time 3
    with value 33835 at 33.835:

| Entry balance or change | Expect |
|---|---|
| `9000.00` | true |
| `9650.00` (350.00 against 338.35) | false |
| `10338.35` (outstanding debt) | false |
| step 389.10 (`9610.90`) and 389.11 (`9610.89`) | false, true (15% of 338.35 is 50.7525) |
| `9000.00`, entry without a rate, or base amount 0 | false |
| `9000.00`, entry without a balance, or `earlier[0]` without one, or `earlier` empty | false |
| `9000.00`, same time as `earlier[0]`, or an earlier one | false |
| `9000.00`, date before that of `earlier[0]` | false |
| `9000.00`, no proof: `earlier[1]` has balance `10200.00` | false |
| the same, but the entry names `THB`, or `earlier[1]` does | true |
| `9000.00`, `earlier[1]` names `USD` | false |
| `9000.00`, the only equal step has amount 0 | false |
| account in USD: all steps equal their USD amounts, entry 10 USD lowers by `10.00` | false |

- [ ] **Step 2:** both files fail: no `account`, no module.
- [ ] **Step 3: Implement** by `design.md` § Reading a message, Base amount, Balance cross-check. Balances are read with `parseAmount(text, minorDigits(base))`, its sign applied; steps are safe integers.
- [ ] **Step 4:** the `Verify` command of 1.2 passes with `refresh.test.ts` unchanged, then `./verify`.
- [ ] **Step 5: Commit** `feat(bank-mcp): read account figures and decide a transaction's base amount`

---

### Task 1.3: Schema step 4 and valuation in the refresh

**Files:** Modify `ledger/schema.ts`, `ledger/ledger-store.ts`, `ledger/refresh.ts`, `tools/deps.ts`, `tools/ledger-status.ts`, `tools/list-transactions.ts`,
`packages/server/src/server.ts`, `packages/server/src/test-support.ts`; create `tests/support/offline-rates.cjs`; tests `ledger-store.test.ts`,
`refresh.test.ts`, `list-transactions.test.ts`, `ledger-tools.test.ts`, `register-tools.test.ts`, `tests/smoke/mock-line-smoke.test.ts`.

**Interfaces**
- Consumes: 1.1, 1.2.
- Produces:
  - `RefreshDeps.rates: RateLookup` and `BankToolDeps.rates: RateLookup`, both required; the two tools pass `deps.rates` on; `server.ts` sets `rates: getHistoricalRate`
  - `LedgerStore.ratesToAsk(owner: string, sources: readonly SourceRef[], read: readonly RateKey[]): RateKey[]`
  - `publishRefresh(owner, caughtUp, outcomes, rates: readonly RateAnswer[] = [], sources: readonly SourceRef[] = [])`; the defaults keep the existing direct call in `refresh.test.ts` valid
  - `const RATE_RETRY_MS = 1_800_000` in `ledger-store.ts`
  - `type LoggedValues = TransactionFacts & { state: … } & Partial<Valuation>`; entries written from now on always hold both names

- [ ] **Step 1: Tests.**
  - `ledger-store.test.ts`: the step lists gain step 4 (`[2, 3, 4]` where steps are applied, a fourth row `{ step: 4, applied_at: 1500 }`), and the step-3 test expects `[3, 4]`. New
    `adds step 4 and values what is in the base currency`: apply `LEDGER_SCHEMA_STEPS.slice(0, 3)`, insert a THB owner, a source, a 100 THB and a 100 USD row; `applySchemaSteps(db)`
    returns `[4]`; `base_amount` is 100 and null; the other columns are as before; `ledger_changes` is empty.
  - `refresh.test.ts`: a stub `rates` that records its calls and answers from a `Map` of `"date currency"`; `TEMPLATE` stays, a second template in the new tests also captures
    `amount`, `currency` and `balance`. The `new` values of the first test gain `base_amount: 123450, fx_rate: null`. `describe('refreshSources: base amount')`:

| Test | Expect |
|---|---|
| converts at the rate of the date and asks once | `PAY 10 USD`, rate 33.835; then a second USD message of the day, and the store reopened: `base_amount` 33835 and `fx_rate` 33.835 on both, one call `('2026-06-01', 'USD', 'THB', signal)` |
| does not ask for the base currency or for a stated amount | no call; base amounts 100 and 35200; `fx_rate` null |
| asks once for a pair that a new message, a changed one and a stored row need | one call |
| leaves a transaction without a rate unvalued and values it later | `new` with nulls; 29 minutes later no call; at 30 minutes a call, `base_amount` set, one `valued` entry with old nulls and new values, `at` = now |
| values a checked transaction and changes nothing else of it | row equal except the two columns |
| logs only `valued` when the message also changed without other facts | kinds `new`, `valued` |
| follows a changed amount | 10 → 20 USD: 67670, no new call; `revised` with both base amounts |
| follows a changed stated amount | 352 → 353 THB: 35300, `revised` |
| takes the value away when the new currency has no rate | nulls, `revised` |
| keeps the base amount of a checked transaction whose message changed | row equal |
| does not ask for a text that is no currency code | `PAY 10 ฿`: no call, unvalued |
| asks again when the last try lies in the future | the clock set back a day after a miss: a call |
| asks for never-tried pairs first | after a miss of USD and 30 minutes, with EUR new: calls `EUR`, `USD` |
| stores a refresh although the lookup throws | the transaction exists, unvalued |
| keeps no rate and no value when the write fails | the trigger of the existing half-way test: rejects; `ledger_fx_rates` empty |
| stores rates per owner | two owners, one chat: two rows in `ledger_fx_rates` |
| values only the sources it refreshes | an unvalued row of another source stays, and its pair is not asked for |

  - `list-transactions.test.ts`: a stub `rates` that answers null by default. The log values of "shows a revised row …" gain `base_amount: '1234.50', rate: null` before and `base_amount: null, rate: null` after; an entry whose stored JSON lacks both names shows `null` for both.
  - `ledger-tools.test.ts`, `register-tools.test.ts`, `packages/server/src/test-support.ts`: `rates: () => Promise.resolve(null)`.
  - `mock-line-smoke.test.ts`, the ledger scenario only: `extraEnv: { NODE_OPTIONS: '--require ' + JSON.stringify(<absolute path of offline-rates.cjs>) }`. The three transactions gain
    `base_amount` 10000, 123450 and 151 (7 JPY at the stub's 0.215 is 1.505, rounded half up), read with the added column.
- [ ] **Step 2:** the new tests fail.
- [ ] **Step 3: Implement.**
  - `schema.ts`: step 4 by the table of `design.md` § Schema step 4, SQL only; its backfill is
    `UPDATE ledger_transactions SET base_amount = amount WHERE currency = (SELECT base_currency FROM ledger_owners o WHERE o.owner = ledger_transactions.owner)`.
  - `refresh.ts`: after all sources are read, `read` = the pairs of outcomes with facts and `needsRate`; `rates = await askRates(deps.rates, base, store.ratesToAsk(owner, sources, read))`; then publish with them. No lookup when the list is empty.
  - `ledger-store.ts`: the publishing order of `design.md` § Publishing. The rate upsert is `ON CONFLICT DO UPDATE … WHERE ledger_fx_rates.rate IS NULL`. `applyReread` returns early for a checked row before it works anything out.
  - `list-transactions.ts`: `toLoggedValues(values, base)` writes `base_amount` as decimal text and `rate` by `rateText`, and leaves `fx_rate` out.
  - `offline-rates.cjs`: wraps `globalThis.fetch`; a URL that starts with `https://api.frankfurter.dev/` is answered with `Response.json({ rates: { [to]: 0.215 } })`, `to` from its query; everything else goes to the original.
- [ ] **Step 4:** the `Verify` command of 1.3 passes, then `./verify`.
- [ ] **Step 5: Commit** `feat(bank-mcp): value ledger transactions in the base currency at a stored rate`

---

### Task 1.4: The balance cross-check

**Files:** Modify `ledger/ledger-store.ts`; test `ledger/refresh.test.ts`.

**Interfaces**
- Consumes: `balanceDisagrees`, `AccountEntry`, the columns of step 4.
- Produces: `balance`, `balance_currency` and `balance_mismatch` written on insert; the first two updated with a re-read of an open transaction, with no log entry of their own.

- [ ] **Step 1: Tests** in `describe('refreshSources: balance cross-check')`. Account `x12`, THB steps `10100.00` → `10000.00` for 100 THB first, then 10 USD at 33.835:

| Test | Expect `balance_mismatch` |
|---|---|
| flags a wide disagreement, also within one refresh | balance `9000.00`: 1, and `base_amount` 33835 |
| does not flag a small one | `9650.00`: 0 |
| does not check a message older than another of its account | the USD message is older but ingested later: 0 |
| does not compare two sources that carry the same identifier | the THB steps are in `c-1`, the USD message in `c-2`: 0 |
| does not check without an account identifier | 0 |
| does not flag an account whose balance is in another currency | USD steps, `10.00` lower: 0, and valued |
| does not check a possible duplicate | an imported 10 USD message with `9650.00` is stored (0); it is gone and two fetched copies of the text appear later in the same minute: 0 on all, although the step is 0 |
| does not check a possible duplicate that failed to read at first | as above, but the template times out on one copy, which a later refresh reads: 0 |
| makes no check when the rate comes later | unvalued with `9000.00`, valued later: 0 |
| keeps the flag when the message changes | flagged, then 10 → 11 USD: 1 |
| compares with the new balance of a changed neighbour | the THB message's balance changes to `9338.35` (log unchanged), then USD with `9000.00`: 0 |

- [ ] **Step 2:** they fail: the flag is never set.
- [ ] **Step 3: Implement.** Before the insert, and only with an account identifier, a balance, an `fx_rate`, a base amount above 0 and `duplicate_group IS NULL` on the message record (read after `groupDuplicates`; the outcome of a retry does not carry its duplicates), read up to 50 rows of the same
  `source` and `account_identifier` joined with `ledger_messages` on `transaction_id`, `ORDER BY m.created_at_ms DESC, t.seq DESC`, as `AccountEntry[]`.
- [ ] **Step 4:** the `Verify` command of 1.4 passes, then `./verify`.
- [ ] **Step 5: Commit** `feat(bank-mcp): flag a converted amount that disagrees with the balance`

---

### Task 2.1: The list

**Files:** Modify `ledger/ledger-store.ts`, `tools/envelope.ts`, `tools/list-transactions.ts`; test `tools/list-transactions.test.ts`, `tools/envelope.test.ts`, `tests/smoke/mock-line-smoke.test.ts`.

**Interfaces**
- Consumes: 1.3, 1.4, `rateText`, `formatAmount`.
- Produces:
  - `LedgerTransaction` gains `base_amount: number | null`, `fx_rate: number | null`, `balance_mismatch: boolean`
  - `interface UnvaluedTotal { currency: string; count: number; in: bigint; out: bigint }`, `LedgerStore.unvalued(owner: string, query: Pick<TransactionQuery, 'resolved' | 'ids'>): UnvaluedTotal[]`
  - `transactionsResult(baseCurrency: string, unvalued: readonly UnvaluedTotal[], fields: Record<string, unknown>): Record<string, unknown>` in `envelope.ts`

- [ ] **Step 1: Tests.**
  - `envelope.test.ts`: `transactionsResult('THB', [], { a: 1 })` equals `{ base_currency: 'THB', unvalued: { count: 0, totals: [] }, a: 1 }`; with KWD `in 5000n out 1000n` (2) and VND `out 100n` (1):
    count 3, `{ currency: 'KWD', count: 2, in: '5.000', out: '1.000' }`, `{ currency: 'VND', count: 1, in: '0', out: '100' }`.
  - `list-transactions.test.ts`: the exact answer gains `base_currency: 'THB'`, `unvalued: { count: 0, totals: [] }`, and the row `base_amount: '1234.50', rate: null, converted: false, balance_mismatch: false`. New:

| Test | Expect |
|---|---|
| shows the same base amount and rate in two lists and asks once | `-10.00 USD`, 33.835: twice `base_amount '338.35'`, `rate '33.835'`, `converted: true`; one call |
| counts an unvalued row on every page and values it later | two THB rows and `-100 VND` last, `limit: 1`: the same `unvalued` (1, VND, `in '0'`, `out '100'`) on all three pages, the row has nulls; with the rate, 30 minutes later: count 0, the row is valued, `changes` ends with `valued` |
| counts only what the filter and `transaction_ids` match | `filter: { currency: 'THB' }` and an id of a THB row: count 0; the id of the VND row: 1 |
| follows a revised foreign amount | `change()` from 10 to 20 USD: `676.70` |
| shows a mismatch | `mark(shop, 'balance_mismatch', 1)`: true |
| counts only the owner's rows | another owner's unvalued row in the same chat: 0 |

  - Smoke: the second page's row has `base_amount: '1.51'`, `rate: '0.215'`, `converted: true`.
- [ ] **Step 2:** they fail.
- [ ] **Step 3: Implement.** `unvalued` and `listTransactions` share one private builder of the `WHERE` parts (owner, filter, ids); the sums are read as `CAST(SUM(…) AS TEXT)` and turned into `BigInt`,
  grouped and ordered by currency. The tool calls both without an `await` between them. The description says what `base_amount`, `converted`, `balance_mismatch` and `unvalued` mean, with the words
  `unvalued gives`, and that amounts are still not to be added up by the agent.
- [ ] **Step 4:** the `Verify` command of 2.1 passes, then `./verify`.
- [ ] **Step 5: Commit** `feat(bank-mcp): show base amounts and the unvalued remainder in the transaction list`

---

### Task 3.1: Documentation

- [ ] **Step 1:** Run the `Verify` command of 3.1: the greps fail.
- [ ] **Step 2: Write.**
  - `docs/guide/tools/list_transactions.md`: the result example, one bullet per new field, the kind `valued`, log values. State: a converted amount is an estimate at a daily rate and not the bank's; a purchase of today keeps
    the last published rate; `balance_mismatch` says that amount and balance disagree, for example after a missed message, not that the amount is wrong; report `unvalued` to the owner next to any figure.
  - `docs/guide/tools/manage_templates.md`: a section on the ledger: `amount` with `currency` is used as the base amount when it is in the base currency; `currency` alone names the account currency; `balance` and `account` serve the cross-check only.
  - `README.md` § Expense ledger: base amount, rate provider and what it receives, `unvalued`. `docs/ARCHITECTURE.md`: `rates.ts`, `valuation.ts`, step 4 with `ledger_fx_rates` in the owner-scoped list, `fx-rates.ts`' signal, `transactionsResult`, the offline smoke stub.
- [ ] **Step 3:** the `Verify` command of 3.1 passes, then `./verify`.
- [ ] **Step 4: Commit** `docs(bank-mcp): describe base amounts, rates and unvalued transactions`

### Task 3.2: Gate

- [ ] **Step 1:** Write `handoff.md` by `openspec/templates/handoff.md`: change size outside `openspec/`, the changed existing assertions, the provider coverage table, the calls of "Decided without you". Commit `docs(openspec): record the state of the base-currency change`.
- [ ] **Step 2:** `./verify task-end` on the clean checkout (time limit at least 320 s) passes; add its result to `handoff.md` and commit.
