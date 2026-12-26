## Design Summary

An owner can keep a cash wallet or a bank account without LINE in the expense ledger. `manage_accounts` `add_account` with
`provider: "standalone"` creates the account together with a source of its own, also as the very first thing in a ledger; cards go
under it with `add_card`. The source has a timezone (the owner's by default) and a review start that the owner can change, and
nothing is ever fetched for it. A mixed refresh reads only the LINE sources; actions that need a chat refuse a standalone source. A
setting of the server, `BANK_RECONCILIATION_WRITES=off`, refuses these new writes and keeps every read: the rollback guard that the
later tasks of the milestone extend.

One capability changes: `expense-ledger`. The change adds no transaction to a standalone account: that is task m1/2 (#255).

## Outcome

Outcome: ready
Authority: the task file statement-reconciliation/m1/1 in https://github.com/raidenyn/line-mcp/issues/254, from the RFC accepted by
the owner on 2026-12-26 (`openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`, Entry and scope). By the
first row of `openspec/decision-policy.md` it is the owner's approval for the scope it settles.

Reconciled with the code at 64ffa75: the task depends on no other task, its assumptions list is empty, and both starting points
exist. Nothing in scope, criteria, contracts or dependencies has to change.

Assumptions, read in the code at 64ffa75 (paths under `packages/bank-mcp/src`):
- A standalone source fits the tables as they are: `ledger_sources.provider` is `TEXT NOT NULL` without a CHECK, the key is `(owner, provider, source_id)`, and `ledger_accounts` refers to a source by its number — `ledger/schema.ts`, steps 1 and 4. So no schema step is needed.
- Every fetch starts in `LedgerRefresher.refresh` or `requestRange` — the four callers of `refresh` and the timer pass whole source lists, so one place can leave out what has no chat — `ledger/refresh.ts`, `tools/{ledger-status,list-transactions,analyze-transactions,manage-templates}.ts`.
- Late valuation takes its sources as an argument of its own (`ratesToAsk` and the parameter `sources` of `publishRefresh`), so standalone sources can take part without a fetch — `ledger/ledger-store.ts`.
- The review rule reads `review_from` of the source of a transaction, whatever its provider — `NEEDS_REVIEW` in `ledger/filter-sql.ts`.
- A UUID is a valid `source_id`: it matches `LINE_SOURCE_ID_RE` — `ledger/validation.ts`.
- `add_card` without an identifier is `invalid_argument` even before the setup, and an existing test holds this — `tools/ledger-tools.test.ts`, "answers a wrong type…". A card without an identifier therefore needs an argument that says so.
- `sample_messages` and `manage_templates` take a chat id without looking for a source, so a standalone `source_id` would reach LINE there today — `tools/sample-messages.ts`, `tools/manage-templates.ts`.
- A figure's group filter must list the same transactions (spec "Transactions behind a figure"), and a breakdown by source gives its `source_id`, so `filter.sources` has to accept a standalone one — `BREAKDOWN_VALUES` in `ledger/filter-sql.ts`.
- `cli.ts` is the only reader of the `BANK_` variables and hands them to `createServer` — `packages/server/src/cli.ts`.
- v0.2.0 has no ledger tables, so its rollback is not affected — spec "Databases after a rollback".

Constraints:
- Preserve the owner scope and the error envelope with its six codes — the task; `openspec/specs/expense-ledger/spec.md`, Bank tool envelope, Owner-scoped ledger.
- LINE identifiers, filters and account revisions survive the upgrade; LINE keeps matching by identifier — the task, acceptance criterion 3 and contract "standalone source".
- No full card number, PDF or credential in server data or logs; no merchant diagnostics — the task, Conditions.
- Expose only completed operations; no change to messenger-only tools or live data; no new dependency — the task.
- Existing tests are not changed or deleted to make them pass — the task, If it does not fit.
- Every argument rule is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client` — the same spec, Ledger import boundary.
- Cognitive complexity is at most 15 and a limit in `biome.json` only goes down — `AGENTS.md`, Code style.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- Every call and name in a skill exists on the server — `packages/server/src/skills.test.ts`.

## Approach and alternatives

**Chosen: `add_account` with `provider: "standalone"` creates the source and the account in one write.** The RFC gives each standalone
account a source of its own, so the two are never needed apart, and an owner thinks of a wallet, not of a source.

- `add_source` with `provider: "standalone"`, then `add_account` under it: two calls, a source without an account in between, and a
  second account under the source, which the RFC does not allow.
- A new schema step with a table for standalone accounts: it would duplicate accounts, cards, revisions, paging and filters.

## Key Decisions

No owner answer was needed. Settled by the task or the RFC: one dedicated source per account, shared with its cards; the owner
timezone by default; an editable review start; no fetch; late valuation includes standalone sources; the guard.

Calls on what was left open, by the policy rows "An open design choice" and "A contract needs an additive extension":

- **Ids:** `source_id` and `native_id` of the source are one random UUID that the server makes; the account id is another. None of them changes. A LINE source cannot be added under the `source_id` of a standalone source of the same owner (`conflict`), so a `source_id` names one source.
- **First account:** without settings, `add_account` with `standalone` needs `base_currency` and `owner_timezone`, exactly as the first `add_source`, and creates the settings. Later both are optional and follow the same rules. The answer is `{ settings, source, account }`.
- **Arguments:** `timezone` and `review_from` go with a standalone `add_account`; `source_id` is refused there, since the server makes it. With `provider: "line"` the four new fields are refused. `add_source` stays LINE only.
- **Source actions:** `get_source` and `update_source` take `provider: "standalone"`; `update_source` changes label, timezone and review start. `request_range` refuses it.
- **Cards:** `add_card` takes an optional `provider`. With `"standalone"` the identifier is optional; without `provider` it stays required. A `provider` that is not that of the account is `invalid_argument`. A card cannot move to another standalone account, because that is another source: the rule of today.
- **Duplicates:** a standalone account needs a name that no other standalone account of the owner has, and a card one that no other card of its account has, compared as category names are. Otherwise a retry without a key, or after 24 hours, would make a second wallet. The answer is `conflict` with the holder. LINE records keep their rules.
- **Card numbers:** name, identifier and label of a standalone record are refused when they hold 13 to 19 digits, in one group or in neighbouring groups with spaces or hyphens between them, that pass the Luhn check. The refusal does not repeat the text. LINE records are left alone, because stored identifiers must go on working.
- **LINE-only operations:** `request_range`, `sample_messages` and every `manage_templates` action with a chat refuse a standalone source of the owner with `invalid_argument`, before anything is read. Another owner's id is treated as any unknown chat.
- **Answers of a refresh:** `sources` and `incomplete` of `list_transactions` and `analyze_transactions` name LINE sources only: they say how fresh the messages are. `ledger_status` and `list_sources` list every source; a standalone one has `last_caught_up_at: null` and `last_error: null`.
- **Guard:** `BANK_RECONCILIATION_WRITES` is `on` by default. `off` refuses every write that adds or changes a standalone account, card or source with `conflict` and `details.reason: "writes_disabled"`. Any other text stops the start, before a file is touched, so a typo cannot leave the guard open. A stored answer of an idempotency key is still returned: nothing is written. LINE writes, classification and refreshes go on. The name is that of the RFC's feature, because tasks m1/2 to m1/6 put their writes behind it too.
- **Older binary:** the release before this one would ask LINE for a standalone `source_id` and report an error for it, so the documented way back is the guard, not the older binary.

## Work decisions

Design: detailed — the guard, the two kinds of source and the split of the refresh are contracts that five later tasks build on.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the tasks edit the same store, tool and tests, so no split has disjoint write scopes.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the RFC settles the approach, and each open choice above is local to one function or argument.
- Reversible: holds — no schema step and no data, config or install migration; rows are added only on the owner's request, and no requirement is removed or renamed.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.
Re-check: holds (apply)
Batched review: 1 rounds, clean

## Decided without you

- Review mode: `batch`.
- Re-check: holds (apply)
- Batched review: 1 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- No schema step is needed, so there is no migration and no backup step in this change; the task's "back up before additive migration" starts to matter with m1/2.
- Names of standalone accounts are unique per owner, and names of cards per standalone account, to refuse duplicate retries.
- `add_card` gets an optional `provider`, because a card without an identifier is allowed only under a standalone account.
- Full card numbers are refused in standalone names, identifiers and labels.
- `sources` in the answers of lists and figures leaves standalone sources out.
- The rollback guard is the server setting `BANK_RECONCILIATION_WRITES`.
- `sample_messages` skips the refusal of a standalone id when it runs without a ledger, which only a test does.
- The card number check also takes other dashes, invisible separators and digits of other scripts, beyond the spaces and hyphens that the spec names.
- The missing guard case of the contract test was fixed with the review's high finding, though the reviewer graded it low.
- Four low findings of the whole-branch review are deferred; `handoff.md` lists them.

## Open Questions

None.

## Questions to the owner

None were needed.
