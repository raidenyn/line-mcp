## Design Summary

`manage_accounts` gains accounts of a source and cards under an account, each with a name and the identifier that bank
messages carry for it. A transaction belongs to the account or card of its source whose identifier equals the
`account_identifier` stored on it. That tie is made when a list is read, so it holds for old and new transactions alike
and changes no stored fact. `list_transactions` shows `account` and `card` on each row and filters by both.

Input: task `expense-ledger/m1-ledger/8`, https://github.com/raidenyn/line-mcp/issues/138.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 7e8c902): no scope, criterion, dependency or contract has
to change.

- Prerequisite: #134 merged as PR #177. It declared the filters `accounts` and `cards`, which answer every name with `not_found`.
- Envelope helper: `runTool` in `packages/bank-mcp/src/tools/envelope.ts`.
- Ledger schema steps: `packages/bank-mcp/src/ledger/schema.ts`; the last merged step is 3, this change adds 4.
- Account matching: `readFacts` (`ledger/facts.ts`) stores the captured `account`, without outer white space, as
  `ledger_transactions.account_identifier`; an empty one is `null`. A changed message replaces it like every other fact.
- Filter set: `parseFilter` (`ledger/filter.ts`), `LedgerStore.resolveFilter`, `filterConditions` (`ledger/filter-sql.ts`).
- Paging: `tools/paging.ts` and `ledger/cursor.ts`.
- `npm run verify` in the task is `pnpm run verify` / `./verify task-end` since the move to pnpm.

Assumptions, tested in a throwaway copy of the repository outside the worktree:
- An exact join on (source, identifier) is workable for new and stored transactions — the acceptance criteria run as tool tests in the prototype and pass.
- The join is fast enough without a stored reference or a new index — 20,000 transactions and 100 accounts: each page of 200 in under 20 ms, for both orders and for a filter that matches nothing.
- SQLite lets a unique key on (source, identifier) hold any number of rows without an identifier — tested with two.
- Nothing else has to change for a re-read message: its row follows the new identifier, because the tie is not stored.

Constraints:
- The Ledger data model is frozen once M1 ships and the Tool envelope is frozen: additions only — RFC, Contracts.
- Two records of one source cannot hold the same identifier; it is compared exactly and within one source — the task, Account matching (the owner's answer, 2026-11-24).
- A card sits under one account, one level deep — RFC, Appendix C.
- Schema steps are ordered and additive; merged steps are not edited — `openspec/specs/expense-ledger/spec.md`, Ledger schema steps.
- Every argument rule is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- Another owner's record is answered exactly like an unknown one — the same spec, Owner-scoped ledger.
- Nothing reachable from `ledger/` imports `@raidenyn/line-client` — the same spec, Ledger import boundary.
- No new dependency — the task, Out of scope.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched between the first M1 merge and the end of M4 — the task, Conditions.

## Approach and alternatives

**Chosen: the tie is computed when a list is read.** One rule covers transactions stored before and after the account,
a changed identifier, a moved card and a re-read message. Nothing can drift, and no write has to touch transactions.

- A reference stored on the transaction would need an update in every ingest, re-read, account and card write, and a rule
  for checked transactions, whose facts must not change. It would save a join that costs a few milliseconds.

**One table for accounts and cards.** A card is a row with a parent. A single unique key then keeps an identifier for one
record of a source, whatever its kind; two tables would need a check across them.

## Key Decisions

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- Tying a stored transaction to an account is not a logged change: no fact of the transaction changes.
- An account has a name, an identifier that may be absent, a revision and its times. A card has the same and its account;
  it is added with an identifier.
- The identifier of an account may be absent because some banks name only the card in their messages.
- `identifier: null` on an update clears it. Records cannot be deleted, so this is how an identifier moves to another record.
- A card can move to another account of the same source.
- An own id of the wrong kind (a card where an account is needed, or the reverse) is `invalid_argument`, in an action and in a filter.

## Work decisions

Design: detailed — the actions, their fields and the answers are a contract that `brainstorm.md` does not spell out.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — each task builds on the interfaces of the one before, and they edit the same store and test files.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC settles the rules, and the approach ran as a working prototype before the proposal was written.
- Reversible: fails — a schema step adds a table that holds user data and is frozen once M1 ships.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- The tie between a transaction and its account is computed when a list is read and is not in the change log.
- An account may have no identifier; a card is added with one. Either can be cleared later, which frees it for another record.
- A card can be moved to another account of its source; accounts and cards cannot be deleted.
- A card id in the filter `accounts`, or an account id in `cards`, is `invalid_argument` when it is the owner's own.
- `add_account` and `add_card` compare `expected_revision` with the revision of the settings, as `add_source` does.
- The filters `accounts` and `cards` do not narrow which sources are refreshed; only `sources` does.
- The code and tests were prototyped during planning, outside the worktree.

## Open Questions

None.
