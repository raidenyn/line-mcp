## Design Summary

A template gets an optional boolean `reversal`: its messages report a charge that the bank cancelled. The hint travels
with every read of a message, beside the facts, and is stored on the transaction as the mark `reversal`, which the totals
rule already leaves out. The mark belongs to the classification of a transaction: it follows the hint while the transaction is
open and stays once it is checked. It is one of the logged values, so a changed hint alone lists a transaction in the
effect of a template write and logs `revised`. Rows show `reversal`. An open reversal is answered with its id alone.

Input: task `expense-ledger/m2-classification/13`, https://github.com/raidenyn/line-mcp/issues/192.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 292fa7a): no scope, criterion, dependency, contract or
assumption has to change.

- Prerequisites: #190 is closed by the merged PR #203, #191 by the merged PR #204. "Ready to start when" has no conditions.
- Ledger data model: the columns `ledger_transactions.reversal` (step 2) and `ledger_classification_trace.reversal` (step 9) exist and always hold 0. No schema step is needed.
- Totals rule: `COUNTS_IN_TOTALS` in `ledger/filter-sql.ts` already has `t.reversal = 0`.
- Category evaluation: `MerchantRules.classify` in `ledger/merchants.ts`; `applyClassification` in `ledger/ledger-store.ts` is the one guarded update of an open transaction.
- Classification trace: `traceClassification` already copies the column `reversal`.
- Checked rule: `applyReread` and `rereadValues` skip a checked transaction; `LedgerStore.classify` is the only way into the state.
- Effect of a template write: `checkWrite` in `ledger/template-check.ts` compares through `rereadValues`; the token covers the logged values.
- Template file: `NamedTemplateSchema`, `toStored`, `fromStored` in `template-store.ts`. A template goes into the file as it is, so a new optional field needs no code there.
- No preset (`assets/presets/scb.json`, `cardx.json`) reads a cancellation message, so none gets the hint.

Assumptions, tested in a throwaway clone of 292fa7a outside the worktree:
- The loader of v0.2.0 reads a template with the hint, parses with it as before and keeps the field — `template-rollback.test.ts` passes there.
- The mark among the logged values is enough for the effect, the token and the log entry, with no code in `template-check.ts` — tested there.
- An upgrade reads and logs nothing for stored transactions: every mark is 0 and no template has the hint — follows from the comparison in `rereadValues`; the existing test "logs nothing for a converted transaction that reads the same" passes there.
- The change breaks no other check — lint, `packages/bank-mcp`, `packages/server`, `tests/architecture`, `tests/release` and `tests/smoke` pass there.

Constraints:
- The Ledger data model and the Tool envelope are frozen: additions only — the task, Design constraints.
- Only `classify_transactions` leads into `checked`, and nothing but another answer changes a checked classification — the task, Checked rule.
- The rule of the totals is written once, `COUNTS_IN_TOTALS` — the task, Totals rule.
- The template file stays readable by v0.2.0: fields are added, none changes — `adr-template-storage.md`.
- Another owner's id is answered exactly like an unknown one — `openspec/specs/expense-ledger/spec.md`, Owner-scoped ledger.
- Every argument is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- No new dependency — the task, Out of scope.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched before the end of M4 — the task, Conditions.
- Three tests are known to fail on a busy machine; run their file alone and do not weaken them — the task, last acceptance criterion.

## Approach and alternatives

**Chosen: the hint is part of what a read gives (`MessageRead.reversal`), and the mark is a logged value.** Insert,
re-read and the effect of a template write already share `newValues` and `rereadValues`, so each follows from one member.

- Setting the marks at once when a template is saved: templates are shared between owners, and each owner's ledger follows in its own refresh; the task asks for that too.
- Deriving the mark from the template when a row is read: a checked transaction must keep its mark, and the totals rule is one SQL condition on the stored row.

## Key Decisions

Calls on what the task leaves open, by the policy row "An open design choice that adds no dependency":

- Log values: a boolean `reversal` in every entry with values. An entry from before this change has none and shows `false`, which was true then.
- Row: `reversal` stands before `refunded`.
- Only `true` in a template is the hint. The tool refuses anything but a boolean; another value in a file edited by hand counts as no hint and does not stop the source.
- `reversal: false` is stored as given and reads like a template without the field.
- When no template reads the message of an open reversal any more, the mark stays, as the facts do.
- The id alone checks any open reversal, not only one without a category: it keeps the category it has. For a checked reversal it repeats the stored answer and changes nothing.
- The reversal mark counts as an answer, so the refunded mark of a checked reversal can be taken off without a category, and `refunded: false` alone checks an open reversal.
- An id alone that is not the owner's transaction is `not_found`. Before, an id alone was `invalid_argument` whatever it named; now the store has to look at the transaction first.
- No argument sets or removes the reversal mark: it comes from the template only.

## Work decisions

Design: detailed — the member that carries the hint and the order of the refusals touch the contracts of the re-read, the effect and the answers.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the tasks build on each other and edit the same store file.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the RFC and the task settle the rules, and the approach ran as a working prototype before the proposal was written.
- Reversible: holds — no schema step, no migration, no removed or renamed requirement; the template file gains one optional field that the old release ignores.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

Re-check: holds (apply)
Batched review: 1 rounds, clean

## Decided without you

- Review mode: `batch`.
- Re-check: holds (apply)
- Batched review: 1 rounds, clean
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Reviewer: claude-opus-5-6 at medium for apply reviews and the head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Whole-branch review: clean in round 1; three low findings deferred: the workflow rows of both overviews and the README do not mention the id-alone answer; no test asserts the refunded-mark text of the template argument; the description of the `refunded` argument does not name a cancelled charge.
- Log entries hold `reversal` as a boolean; entries from before this change show `false`.
- An open reversal with a category can be answered with its id alone too, and keeps that category.
- `refunded: false` alone checks an open reversal, and takes the refunded mark off a checked one without a category.
- An answer with only an id that the owner does not have is `not_found`; it was `invalid_argument`.
- A `reversal` that is no boolean in a template file edited by hand counts as no hint.
- The code and tests were prototyped during planning, outside the worktree. The plan holds the tested diffs, which makes it longer than the plan skill advises, as in #190 and #191.

## Open Questions

None.
