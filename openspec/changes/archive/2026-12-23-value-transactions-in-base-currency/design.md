## Context

Task [#137](https://github.com/raidenyn/line-mcp/issues/137) values every stored transaction in the owner's base currency.
`brainstorm.md` holds the decisions, the evidence and the constraints; this file adds the contracts and the exact rules.

Current state (`9555bf3`): `refreshSources` fetches, reads messages into `TransactionFacts` and publishes in one transaction.
A template can also capture `amount` and `currency` (the amount in the account's currency) and `balance`; the ledger drops them.

Since `7e8c902` (#179), merged into the branch during apply, the one refresh path is `LedgerRefresher`: the rate lookup is its
option `rates`, not a member of `BankToolDeps`, and it runs in `ingest` before the publish. A stopping server asks for no rate.

## Goals / Non-Goals

**Goals:** a stored base amount and rate, late valuation, the balance cross-check, the unvalued remainder on the list.

**Non-Goals:** totals in the base currency, a second provider, another base currency, a corrected amount, changes to `get_transactions`.

## Decisions

### Modules

```
packages/bank-mcp/src/
  fx-rates.ts              getHistoricalRate(date, from, to, signal?)
  ledger/money.ts          + readDecimal, rateText, convertAmount
  ledger/facts.ts          readFacts returns { facts, account }
  ledger/rates.ts          new: RateLookup, RateKey, RateAnswer, askRates() (async, time limits)
  ledger/valuation.ts      new, pure: valueOf(), balanceDisagrees()
  ledger/schema.ts         + step 5
  ledger/refresh.ts        asks for the rates between reading and publishing
  ledger/ledger-store.ts   ratesToAsk, writing values, late valuation, unvalued()
  ledger/refresh.ts        + RefresherOptions.rates: RateLookup
  tools/envelope.ts        + transactionsResult()
  tools/list-transactions.ts
packages/server/src/server.ts   rates: getHistoricalRate, on the LedgerRefresher
```

### Schema step 5

Planned as step 4; #180 took that number first.

| Where | Column | Meaning |
|---|---|---|
| `ledger_transactions` | `base_amount INTEGER NULL` | minor units of the owner's base currency, without a sign; `NULL` is unvalued |
| | `fx_rate REAL NULL` | the rate applied; `NULL` when none was. `converted` is `fx_rate IS NOT NULL` |
| | `balance_mismatch INTEGER NOT NULL DEFAULT 0 CHECK (… IN (0, 1))` | the result of the cross-check |
| | `balance TEXT NULL` | the balance after the transaction as plain decimal text |
| | `balance_currency TEXT NULL` | the account currency the message names (capture `currency`), `NULL` when it names none |
| `ledger_fx_rates` | `owner`, `date`, `from_currency`, `to_currency` (primary key), `rate REAL NULL`, `asked_at INTEGER NOT NULL` | one row per pair that was asked for; `rate` is `NULL` when there was none |

Indexes: `ledger_transactions (owner, source) WHERE base_amount IS NULL`, and `ledger_transactions (source, account_identifier)
WHERE account_identifier IS NOT NULL`. The step then sets `base_amount = amount` on the rows whose currency is their owner's base currency, with no log entry.

### Reading a message

`readFacts` returns `{ facts: TransactionFacts, account: AccountFigures } | null`. The facts stay as they are.
`AccountFigures` is `{ amount: number | null, currency: string | null, balance: string | null }`:

- `currency`: the capture `currency`, trimmed, through the aliases and `currencyCode`, like the original currency; empty is `null`.
- `amount`: the capture `amount` in minor units of that currency, without its sign; `null` without a currency or when it is not a number.
- `balance`: the capture `balance` as `-?digits[.digits]`, spaces and thousands separators removed; `null` when it is not a number.

### Base amount

`valueOf(facts, account | null, base, rate | null): { base_amount: number | null, fx_rate: number | null }`, first match:

| Case | `base_amount` | `fx_rate` |
|---|---|---|
| `facts.currency` is the base currency | `facts.amount` | `null` |
| `account.currency` is the base currency and `account.amount` is known | `account.amount` | `null` |
| a rate is known | converted | the rate |
| else, or the converted amount is above `Number.MAX_SAFE_INTEGER` | `null` | `null` |

`convertAmount(amount, fromDigits, rate, toDigits)` = amount × rate × 10^(toDigits − fromDigits), rounded half up, in `BigInt`
over the shortest decimal text of the rate (`String(rate)`, exponent form included). `rateText(rate)` is that text without an exponent.

### Rates

`RateLookup = (date, from, to, signal: AbortSignal) => Promise<number | null>`. A rejection and a value that is not a finite
number above zero count as "no rate".

Per refresh, inside `oneAtATime`, after all sources are read:

1. Needed pairs (date, currency): of the facts just read that need a conversion, and of the unvalued stored transactions of the refreshed sources.
2. `ratesToAsk` drops a currency that is the base currency or does not match `^[A-Z]{3}$`, a pair with a stored rate, and one
   asked for less than 30 minutes ago (an `asked_at` in the future does not count, as for a clock set back). Order: never asked first, then the longest ago; then the newest date.
3. `askRates` runs up to 5 lookups at a time, each cut off after 5 seconds also when the lookup ignores its signal, and starts
   none once 10 seconds have passed since the first. So a refresh waits at most about 15 seconds. It returns an answer per lookup it started.
4. `publishRefresh` stores the answers with `asked_at = now`, then values and writes from the stored rates. A stored rate is never replaced.

The refresh stays one compare per owner at a time, so nobody else changes the owner's rows between steps 1 and 4.

### Publishing

In the one transaction, after `last_caught_up_at`:

1. Store the rate answers.
2. Late valuation: each unvalued transaction of the refreshed sources that `valueOf` can now value (without account figures) gets its base amount and rate,
   whatever its state, and a log entry `valued`. Nothing else of it changes.
3. The outcomes, in their order:

| Outcome | Value |
|---|---|
| New transaction | `valueOf` with the stored rate; the balance; the cross-check below; log `new` |
| Re-read, open transaction | `valueOf` with the new facts; the new balance and its currency are stored. `revised` when a fact, the base amount or the rate differs. `balance_mismatch` stays |
| Re-read, checked transaction | nothing changes, the base amount and the balance included |
| Unreadable or failed | nothing changes |

Late valuation runs before the outcomes, so a `revised` entry never hides a late rate.

`LoggedValues` gains `base_amount` and `fx_rate`. `new`, `revised` and `valued` hold the full values. Entries written before
this change lack the two names; the list shows them as `null`.

### Balance cross-check

Only when a transaction is inserted. `balanceDisagrees(transaction, account, earlier, base): boolean` is pure; `earlier` are up
to 50 transactions with the same source and account identifier, newest message time first. All of these must hold, else the result is `false`:

1. The transaction has an account identifier, a balance, an `fx_rate` and a base amount above 0, and its message record has no `duplicate_group`.
2. `earlier[0]` exists, has a balance, an earlier message time than the transaction and no later date. As `earlier` is sorted, the transaction is then the newest of its account.
3. The account's balances are in the base currency. No message among the transaction and `earlier` names another account
   currency, and there is proof: one of them names the base currency, or some neighbours `earlier[i]`, `earlier[i + 1]` both
   have balances whose difference, without its sign, is exactly the amount of `earlier[i]`, which is above 0 and in the base currency.
4. With `step` = |balance − balance of `earlier[0]`| in minor units and `expected` = the base amount: `|step − expected| × 100 > 15 × expected`.
   Signs are left out, as in `applyBalanceDiffs`: some cards state the outstanding debt, which rises with a purchase.

The store reads `earlier` before it inserts, and only when point 1 holds. It covers transactions stored earlier in the same refresh.

### list_transactions

- Row, after `direction`: `base_amount` (decimal text in the base currency, or `null`), `rate` (`rateText`, or `null`), `converted`, `balance_mismatch`.
- Log values gain `base_amount` and `rate` in the same form.
- Answer: `transactionsResult(baseCurrency, unvalued, fields)` in `tools/envelope.ts` puts `base_currency` and `unvalued` in front of the tool's own fields. Tools that return or total transactions build their answer with it.
- `LedgerStore.unvalued(owner, { resolved, ids }): UnvaluedTotal[]`, `UnvaluedTotal = { currency, count, in: bigint, out: bigint }`,
  by currency code. It uses the conditions of the list without the cursor and the page size, and is read with no `await`
  between it and the page, so both show one state.

```json
"base_currency": "THB",
"unvalued": { "count": 3, "totals": [{ "currency": "VND", "count": 3, "in": "0", "out": "1200000" }] }
```

The amounts have the digits of their currency. With none, `count` is 0 and `totals` is empty.

### Proof

- Criterion 1, 2 and the open-transaction part of 3: `list-transactions.test.ts` over the real tool and store, with a stubbed provider.
- The rest of criterion 3: `refresh.test.ts`; the table of the cross-check: `valuation.test.ts`.
- Time limits: `rates.test.ts` with fake timers.
- No network: the in-process tests pass a stub. The mock-LINE smoke test starts the compiled server and stores a JPY payment,
  so it passes `extraEnv` with `NODE_OPTIONS=--require <repository>/tests/support/offline-rates.cjs`, which replaces the global `fetch` for
  `api.frankfurter.dev` by a fixed rate and passes every other request on. The test then also proves the production wiring.
- Criterion 4: the coverage result in `brainstorm.md`, copied into the pull request.

## Risks / Trade-offs

- [A hanging provider delays a tool call by up to about 15 seconds] → only when a new pair is needed, and not again for 30 minutes per pair that was tried.
- [A purchase of today gets the last published rate, not today's] → an estimate by the RFC; it stays the same on every read.
- [A currency the provider lacks is asked for at most every 30 minutes, for ever] → bounded by the time limits; the remainder is visible in `unvalued`.
- [A missed bank message widens the balance step] → the flag says that the two disagree, not that the amount is wrong; the guide says so.
- [The check seldom runs on an account with few base-currency steps] → no check is better than a false flag.
- [A foreign row stored before this change is converted even when its message states the base amount, which the ledger did not keep] → accepted: no release contains such a ledger, and a changed message corrects the row.
- [The cross-check reads the account's messages for each new converted transaction] → 7.6 ms at 5,000 transactions.

## Migration Plan

Step 5 runs when the ledger opens. Base-currency rows are valued at once, foreign ones by the next refresh. The previous build
ignores the new columns and table; rows it stores meanwhile have no base amount and are valued by the next refresh of this
build, for which late valuation also covers a transaction in the base currency (no rate needed). Facts the previous build revises
meanwhile keep the old base amount; no release has step 5 before M4 ends, so this only concerns builds of `main`.

## Open Questions

None.
