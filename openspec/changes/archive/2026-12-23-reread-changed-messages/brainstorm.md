## Design Summary

The refresh compares every stored message of a source with the ledger's record, not only the ids. A known message whose
text or creation time changed is read again: its open transaction takes the new facts and the change log gets `revised`
with both sets, or the transaction keeps its facts and the log gets `unreadable` when no template reads the new text. A
fetched message that replaced one imported message takes over its record, so the transaction keeps its id. When that match
is not certain, every transaction stays and they name each other as possible duplicates. `list_transactions` shows the
possible duplicates, returns the change log on request and filters by "changed since" a day.

Input: task `expense-ledger/m1-ledger/6`, https://github.com/raidenyn/line-mcp/issues/136.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 7f74d8f): no scope, criterion, dependency or contract has
to change.

- Prerequisite: #134 merged as PR #177; #133, which it needs, as PR #176.
- Refresh entry point: `refreshSources` in `packages/bank-mcp/src/ledger/refresh.ts`. The compare step is `readSource`
  there, which today only skips the ids of `LedgerStore.recordedMessageIds`.
- Ledger schema steps: `packages/bank-mcp/src/ledger/schema.ts`; steps 1 and 2 are merged, this task adds step 3.
- Change log: `ledger_changes` has `kind`, `at`, `old_values`, `new_values`; only `new` is written so far.
- Filter set: `ledger/filter.ts` declares `changed_since` and refuses it "until the re-read task", which is this one.
- `ledger_transactions.duplicate_of` is the owner's mark of M2, not the flag of this task.
- The assumptions Duplicate flag in M1 and Initial state hold in the code.
- `npm run verify` in the task is `pnpm run verify` / `./verify task-end` since the move to pnpm.

Assumptions, tested in a throwaway clone outside the worktree, where the whole change ran with the unit, architecture and
smoke tests passing:
- The rule can be decided from the record and the cache alone — `SqliteMessageCache.upsertMessages` deletes at most one
  `export-` row per new fetched id, with equal text in the same minute; a test with the real cache and export parser shows it.
- Comparing whole messages is cheap enough — 20,000 recorded messages of 200 characters: about 0.2 s per compare with
  nothing changed, 0.4 s with a new message and a gone one. No revision counter or partial read is needed.
- "Changed since" needs no new index — 20,000 transactions: 54 ms for a filter that matches nothing; `ledger_changes_transaction` serves it.
- Two overlapping refreshes can store both the imported message and its fetched copy — a test in which the copy arrives
  while a refresh is reading fails without the queue of Key Decisions and passes with it.
- The installed SQLite sorts inside `json_group_array(… ORDER BY …)` — used by the prototype.
- A failed re-read cannot use `read_failed_at` — step 2 has `CHECK (transaction_id IS NULL OR read_failed_at IS NULL)`,
  and SQLite drops a CHECK only by rebuilding the table, which is not additive.

Constraints:
- Nothing reachable from `ledger/` imports `@raidenyn/line-client` — `openspec/specs/expense-ledger/spec.md`, `tests/architecture/import-boundaries.test.ts`.
- Schema steps are ordered and additive; merged steps are not edited — the same spec.
- The LINE cache keeps its schema and the ledger only reads it — RFC, Cache-untouched.
- All changes of one refresh are written in one database transaction — RFC, Publish-whole.
- A checked transaction keeps its facts — RFC, Checked-is-final. No tool can check one before M2.
- A stored transaction is never deleted; no new dependency — the task, Out of scope.
- Names of the Filter set are added, not renamed — RFC, Contracts.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched between the first M1 merge and the end of M4 — the task, Conditions.

## Approach and alternatives

**Chosen: one pure compare, one compare per owner at a time.** A function takes the recorded and the stored messages of a
source and returns the reads to do, each with the record it belongs to and its possible duplicates. The refresh reads them
through the templates and publishes as before. An owner's compares run one after another, so what the compare decided still
holds when it is written.

- Deciding the id-change rule again inside the write transaction would also be safe, but needs the cache read twice and
  the rule in two places.
- Accepting the race was rejected: it stores one payment twice without a flag.

**The flag lives on the message record, as a group number.** Records of one possible-duplicate group share it, and the
flag of a transaction is derived from the other records of its group that have a transaction.

- On the transaction it would miss a message whose first read failed and that gets its transaction in a later refresh.
- Deriving it from the texts on every list is not possible: whether a message was gone when the other came is only known then.

## Key Decisions

All of these are the agent's calls inside the open choices of the task.

- **Identical text and minute** as in the cache: exact text, and creation times in the same UTC minute.
- **When the record is carried over**: exactly one recorded message with that text and minute, it is gone and was imported,
  and exactly one stored message with them, which is new and fetched. A second gone message, also a fetched one, prevents
  it: the task and the RFC's Identity section say that nothing else shares the minute and text.
- **When the flag is set**: a new message is recorded next to a gone one with the same text and minute, and nothing is
  carried over. The group holds the new, the gone and the surviving ones. Two messages that LINE holds side by side,
  with none gone, are two payments and not flagged.
- **The flag decides nothing**: flagged rows still count in totals and need review, as the RFC says.
- **`revised` only when a fact differs.** A changed text that reads the same updates the record and logs nothing, so
  "changed since" does not return rows that look the same.
- **Log values** are the full facts and the state, as `new` stores them already; `unreadable` has none, because nothing changed.
- **A changed message without a transaction** that a template now reads becomes a transaction with a `new` entry.
- **A failed re-read** keeps the facts, records the new text and is retried under the same limits as other failed reads,
  from the ledger's own copy, so it also works once the message has left the cache.
- **A checked transaction** is left as it is and gets no `revised` entry. The proposal belongs to M2.
- **The state stays** on a re-read: without merchants there is nothing to work it out from.
- **"Changed since" a day** matches a row with any log entry on or after the start of that day in the owner's timezone,
  `new` and `unreadable` included. A total also moves when a late message arrives, and the kinds tell them apart.
- **`possible_duplicates`** on a row lists the ids of the other transactions, which `transaction_ids` can fetch. It is always present.
- **`include_changes`** adds `changes` to each row, oldest first, with amounts as decimal text like the row.

## Work decisions

Design: detailed — the compare rule, the record columns and the row fields are used by later tasks, and the task's text allows incompatible choices.

Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning, and the tasks share files, so their order matters.

Execution: direct — each task needs the one before, so no part can be worked on concurrently.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC settles the rules, and the approach ran as a working prototype before the proposal was written.
- Reversible: fails — a schema step extends tables that hold user data, and a re-read replaces stored facts.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- `changed_since` also returns rows that were first stored since that day, not only revised ones.
- A changed text that gives the same facts is recorded but not logged as `revised`.
- A second gone message with the same text and minute, also a fetched one, prevents carrying the id over; the transactions are flagged instead.
- Two overlapping refreshes of one owner compare one after the other; the second waits for the first.
- A re-read whose template fails to run keeps the facts and is retried, with its own mark, since the existing one is not allowed on a message with a transaction.
- A refresh that waited for its turn reads the source timezone again (whole-branch review, low; fixed and re-reviewed).
- A record keeps its `duplicate_group` after its text changes, so two groups can join through it (whole-branch review, low; deferred).
- The code and tests were prototyped during planning; apply took each task's tests first, saw them fail, then applied the implementation.
- Specs are synced by the archive step ("Sync now").

## Open Questions

None.
