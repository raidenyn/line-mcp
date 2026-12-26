## Context

`brainstorm.md` holds the choices with their reasons, the constraints with their sources and the rejected alternatives. This file fixes
the contracts and says where each part goes. Paths are under `packages/bank-mcp/src` unless they start with another folder.

Today `provider` is the literal `'line'` in every type, `LedgerStore.addSource` creates the settings, and `LedgerRefresher` takes each
source for a chat.

## Goals / Non-Goals

**Goals:**
- A standalone account with stable ids, timezone and review start, which later tasks can bind entries to by account or card id.
- One place that keeps standalone sources away from LINE, held by types.
- One guard that a later write joins with one call.

**Non-Goals:**
- Transactions of standalone accounts, a direct account id on a transaction, and everything of #255 and later.
- A per-owner or per-call guard. It is a setting of the server, for its operator.

## Decisions

### Providers in types

`ledger/source-port.ts` exports `SourceProvider = 'line' | 'standalone'`. `SourceRef.provider` becomes `SourceProvider`, and
`LineSourceRef` is `SourceRef & { provider: 'line' }`. The three members of `SourcePort`, `requestRange` and the private fetch methods of
the refresher take a `LineSourceRef` (or `LedgerSource` narrowed to it), so the compiler refuses a standalone source there. `LedgerSource`,
`LedgerAccount` and `LedgerTransaction` get `provider: SourceProvider`. The guard `isLineSource` stands beside the types.

### Storage: no schema step

A standalone source is a row of `ledger_sources` with `provider = 'standalone'` and a random UUID as both `native_id` and `source_id`. Its
account is a row of `ledger_accounts` without a parent; its cards have that account as parent and the same `source`. "One account per
source" holds because no write adds a second one: `add_account` with `line` finds LINE sources only, and with `standalone` always
makes a new source.

### Store

- `addStandaloneAccount(owner, input, keys): { settings, source, account }` runs in `LedgerStore.write`, so the idempotency key is looked up first. Order: guard, card number, settings, name, then both rows.
- The part of `addSource` that creates or checks the settings moves to a private `settingsForAdd(owner, input, keys, now)`, used by both. Its behavior and messages stay. The message "required for the first source" stays true, since the account brings its source.
- The insert of a source moves to a private `insertSource`, shared too: it holds the default of `review_from`.
- `addSource` refuses a `source_id` that a standalone source of the owner has, with the `conflict` of a registered source.
- `getSource` and `updateSource` take a `SourceProvider`. `accountPage` takes a provider with its source id, so an id is looked up under the provider that the caller named.
- `resolveFilter` finds a named source among the standalone ones first, then among the LINE ones; the `not_found` of an unknown id stays as it is.
- `addCard` gets `identifier: string | null` and an optional `provider`. A provider that differs from that of the account is `invalid_argument` on `provider`. The tool allows a missing identifier only with `provider: "standalone"`, so `null` never reaches a LINE account.
- Every write to a standalone record passes `requireStandaloneWrite(texts)`: the guard first, then the card number check of the given name, identifier and label. `updateSource` and `changeAccount` call it once they know that the record is standalone, before the revision check. `addCard` calls it after the revision check, the account and the provider, because the order of its LINE checks stays. So an unknown id is `not_found` also with the writes off, and says nothing new.
- The free name is checked by `requireFreeName(owner, parent, name, except)`: it compares `labelKey` of the names of the owner's standalone accounts, or of the cards of one account. It runs on an add, and on an update that changes the name. An owner has few of these, so they are read and compared in code, as SQLite's `lower` knows only ASCII. A changed case of the own name is allowed.

New code goes to a new file where it needs no database: `ledger/standalone.ts` with the card number check. It splits a run of digits, spaces and hyphens into its groups and tests every series of whole neighbouring groups that has 13 to 19 digits, so a year beside a card number does not hide it, and a long number written in one piece is tested once. `ledger-store.ts` has a limit
of 27 in `biome.json`; new functions stay at 15 or less, and the limit is lowered when the highest score falls.

### Rollback guard

`LedgerStoreOptions.reconciliationWrites?: boolean`, default `true`. The public method `requireReconciliationWrites()` throws

```text
conflict  "New writes for accounts without LINE are turned off on this server; everything can still be read."
action    "Tell the owner that the operator of the server has turned them off. Do not retry."
details   { reason: "writes_disabled" }
```

It is called inside the write, after the replay of an idempotency key and before any other look at the state. A later task calls the same
method at the start of each new write, and widens the message.

`packages/server/src/cli.ts` reads `BANK_RECONCILIATION_WRITES` with `parseSwitch(name, raw)`: unset or blank is `undefined`, `on` and
`off` in any case are `true` and `false`, anything else throws an error that names the variable. `ServerOptions.bankReconciliationWrites`
takes the value to the store. `parseSwitch` runs before `createServer`, so nothing is opened with a bad value.

### Refresh

`LedgerRefresher.refresh` keeps its signature. It fetches the LINE sources only and answers for these only. `ingest` gets the LINE
sources as today, and one more list `valued` with the others. That list goes only to `ratesToAsk` and to the `sources` of `publishRefresh`,
where late valuation reads it. So a call for standalone sources alone still values them, and opens no fetch. `requestRange` takes a LINE source
and passes no `valued`. `readSource`, the logs, `last_error` and `last_caught_up_at` never see a standalone source.

### Tools

`manage_accounts`: the checks stay in the plan functions, before the store.

| Action | `line` | `standalone` |
| --- | --- | --- |
| `add_source` | as today | `invalid_argument`, naming `add_account` |
| `get_source`, `update_source`, `list_accounts` | as today | the same, for the UUID |
| `add_account` | `source_id` required; `timezone`, `review_from`, `base_currency`, `owner_timezone` refused | `name`; `identifier`, `timezone`, `review_from` optional; the two setup fields as in `add_source`; `source_id` refused |
| `add_card` | `provider` optional, `identifier` required | with `provider: "standalone"` the identifier is optional |
| `request_range` | as today | `invalid_argument` on `provider` |

`requireProvider(value, allowed)` takes the providers of the action. A refused field is `invalid_argument` with `details.field`.
`SETUP_ACTION` also names `add_account` with `provider: "standalone"`, for an owner without a chat.

`sample_messages` and `manage_templates` call `LedgerStore.requireChat(owner, chatId, field)` after their argument checks and before any
read, replay or plan. It refuses the id of a standalone source of this owner with `invalid_argument`. Any other id passes, before a setup
too, so both tools go on working for a chat that is no source.

`fetchFields` needs no change in behavior: it shows what the refresh answers. The descriptions of `list_transactions` and `analyze_transactions` say that `sources` names the LINE sources of the query.

### Tests

- New `tools/standalone-accounts.test.ts`, on a file database with the real tools: the four scenarios of the task, named "standalone source 1" to "4". The restart of scenario 1 closes the store and opens the file again.
- Scenario 2 counts the calls of the source port and puts an unvalued transaction on a standalone account by SQL, because no tool adds one yet.
- Scenario 3 builds a database with the 13 steps, a LINE source, account, card and transaction written by SQL, opens it, adds a standalone account and compares the LINE rows, the filters and the revisions with those before.
- `contracts.test.ts` gets the contract "standalone source" for the later tasks. Existing cases stay as they are.
- `packages/server`: `cli.test.ts` for `parseSwitch`; `ledger-isolation.test.ts` for two owners. The smoke test runs the compiled server with the writes off over a data root that has a wallet.

## Risks / Trade-offs

- [An older binary treats a standalone source as a chat, asks LINE for its UUID and reports an error] → `README.md` says to use the guard for a rollback, and to back up the data root before an older binary is used on it.
- [The card number check can refuse a harmless long number, about one in ten of that length] → only for standalone records; the last digits are enough as an identifier, and the message says so.
- [A person wants two wallets with one name] → the `conflict` names the holder, and any other name works.
- [The guard is forgotten in a later write] → it is one method, and the contract test of the guard is the place to add each new write.

## Migration Plan

No schema step. A new version can be started on an existing data root as it is. To turn the feature off, set
`BANK_RECONCILIATION_WRITES=off` and restart; to turn it on again, remove it and restart. No data is changed by either.

## Open Questions

None.
