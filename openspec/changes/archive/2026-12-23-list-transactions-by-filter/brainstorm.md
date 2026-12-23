## Design Summary

A new tool `list_transactions` returns the owner's stored transactions, one row per bank message, narrowed by the filter
set of the RFC. It refreshes the queried sources, then answers one page in ingest order, or in transaction-date order on
request. A cursor continues after the last row returned. Rows carry both times, an exact decimal amount,
`counts_in_totals`, and the shortened message text only when asked for. The source lists of `ledger_status` and
`manage_accounts` are paged with the same cursor. The filter set, the cursor and the text rule are built as shared
modules, because later tasks reuse them.

Input: task `expense-ledger/m1-ledger/4`, https://github.com/raidenyn/line-mcp/issues/134.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 32a4157): no scope, criterion, dependency or contract has
to change.

- Prerequisite: #133 merged as PR #176.
- Refresh entry point: `refreshSources` in `packages/bank-mcp/src/ledger/refresh.ts`; it returns `last_caught_up_at` per source.
- Envelope helper: `runTool` in `packages/bank-mcp/src/tools/envelope.ts`.
- Rows: `ledger_transactions`, `ledger_messages` of schema step 2 (`ledger/schema.ts`). The review order is `seq`, unique per owner.
- "Needs review" is defined once in SQL, in `LedgerStore.transactionCounts`; the filter must share it.
- The assumptions Initial state, Empty filters in M1 and Ack token with M2 hold in the code.
- `npm run verify` in the task is `pnpm run verify` / `./verify task-end` since the move to pnpm.

Assumptions, tested in a throwaway copy of the repository outside the worktree:
- The MCP SDK keeps `type`, `enum` and `properties` that `.meta()` puts on a `z.unknown()` field, so the filter can be
  declared in `tools/list` and still be checked inside the envelope — probed with the installed SDK.
- A tool with an input schema can still be called without `arguments` — `validateToolInput` in the SDK uses `args ?? {}`;
  probed. So giving `ledger_status` two optional arguments breaks no caller.
- `z.looseObject` as input schema passes unknown arguments to the handler, a raw shape drops them silently — probed.
- better-sqlite3 accepts a JavaScript function in a query (`db.function`) and BigInt parameters — probed.
- No new index is needed — 20,000 rows of one owner: each page in under 20 ms, for both orders and for a filter that matches nothing.
- The start of a day exists as one instant also where a clock change skips or repeats midnight — probed for São Paulo, Havana and Apia.

Constraints:
- Nothing reachable from `ledger/` imports `@raidenyn/line-client` — `openspec/specs/expense-ledger/spec.md`, `tests/architecture/import-boundaries.test.ts`.
- Tools reach a source only through the refresh — `openspec/specs/expense-ledger/spec.md`, Source port.
- Every argument rule is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- Schema steps are ordered and additive; merged steps are not edited — the same spec. This change adds none.
- The Tool envelope is frozen; names of the Filter set are added, not renamed — RFC, Contracts.
- No new dependency — the task, Out of scope.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- A changed `Dockerfile` or `docker-compose.yml` (here only the tool count in comments) also needs `pnpm run verify:all` — `AGENTS.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched between the first M1 merge and the end of M4 — the task, Conditions.

## Approach and alternatives

**Chosen: a stateless cursor over a keyset.** The cursor holds the position after the last row, the days of the period,
and a fingerprint of the query. The server stores nothing.

- An offset would repeat or skip rows when a row is added or changes under a filter.
- A snapshot on the server would hide new rows and need storage and expiry; the RFC decided against refusing or freezing a list.

**One `filter` object, not flat arguments.** M2 tags by filter and M3 figures take the same filter next to arguments of
their own, some with the same names (`tags`, `categories`). One nested object keeps the filter identical everywhere.

**A day is a day in the owner's timezone.** The RFC cuts periods in the owner's timezone, while the stored `date` is the
day in the source's timezone. A transaction with a known instant is therefore matched by its instant, one that states only
a day by that day. Comparing the stored `date` alone would be simpler, but would put a Friday-night purchase of a source
in another timezone into the next week.

## Key Decisions

All of these are the agent's calls inside the open choices of the task.

- **Page size**: 50 by default, 200 at most, for transactions and for sources.
- **Cursor**: opaque base64url text. The caller repeats the query; a cursor of another list, filter, id list or order is
  `invalid_argument`. Page size and raw text may change between pages. It names no owner: used by another owner it
  is only a position in that owner's own list.
- **A preset stays put**: the cursor carries the days of the first page, so `today` does not move at midnight while paging.
- **Every call refreshes**, a call with a cursor too, as the RFC says of tool calls. `list_transactions` refreshes the
  sources of the query, `ledger_status` all sources.
- **Presets**: `today`, `yesterday`, `this_week`, `previous_week`, `this_month`, `previous_month`, `this_year`,
  `previous_year`, as whole calendar days, both ends included. `this_week` and its like include days still to come.
- **Date order**: by `date`, then the instant (a row without one first), then ingest order.
- **Amounts** are returned as exact decimal text without a sign, plus `direction`. Minor units in the answer would make the agent convert.
- **Amount range**: compared in each transaction's own currency, as decimals, both ends included. It is the only amount stored so far.
- **`state`** takes one value; `open` stands for the three open states.
- **`changed_since`** is declared and answered with `invalid_argument` until the re-read task adds its matching. Ignoring it would return a wrong list silently.
- **`accounts` and `cards`**: no account exists yet, so a name is `not_found`, like a merchant or a tag.
- **`transaction_ids`**: an argument next to `filter`, because the acceptance criteria ask for `not_found` on a request for another owner's transaction. It is not part of the filter set.
- **An argument outside `filter`** is refused. A dropped `period` would return everything and look like an answer.
- **Raw text**: at most 500 characters, the ellipsis included, cut between code points.
- **Rows** show `category: null`; no category exists before M2. Marked duplicates cannot exist before M2 either, so hiding them from lists comes with the mark.

## Work decisions

Design: detailed — the filter, the cursor and the period rule are contracts of later tasks, and the task's text allows incompatible choices.

Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning, and tasks share files, so their order matters.

Execution: direct — each task needs the one before, so no part can be worked on concurrently.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the RFC settles the contracts, and the approach ran as a working prototype before the proposal was written, so no open decision carries the later artifacts.
- Reversible: holds — no schema step, no migration, no removed or renamed requirement; nothing is released before the end of M4.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

Re-check: holds
Re-check: holds (apply)
Batched review: 1 rounds, clean

## Decided without you

- Review mode: `batch`.
- Re-check: holds (apply)
- Batched review: 1 rounds, clean
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- `transaction_ids` is an addition next to the filter set, to answer a request for a transaction by id.
- `changed_since` is declared but refused with `invalid_argument` until the re-read task; `accounts` and `cards` answer `not_found` until accounts exist.
- A transaction with a known instant belongs to its day in the owner's timezone, which can differ from the `date` shown for a source in another timezone.
- The amount range compares each transaction in its own currency.
- `ledger_status` and `manage_accounts` `list_sources` return at most 50 sources by default; before, all of them. Both answers gain `next_cursor`.
- `parseReviewFrom` is renamed to `parseDay`, because the filter reads dates by the same rule; its tests change in the name only.

## Open Questions

None.
