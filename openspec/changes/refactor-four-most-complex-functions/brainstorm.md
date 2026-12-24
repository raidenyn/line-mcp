## Design Summary

Issue #217: split the four most complex production functions into functions that each score 15 or less, with no change in behaviour, and lower the limits of their files in `biome.json`. Each function is split by responsibility inside its own file. Branches that move and have no test get one first, on the unchanged code.

| Before | Function | After (prototype) | Limit in `biome.json` |
|---|---|---|---|
| 73 | `packages/bank-mcp/src/ledger/template-check.ts:99` `checkWrite` | 14, new functions at most 11 | 73, entry removed |
| 52 | `packages/line-client/src/client.ts:641` `completeLogin` | 6, new functions at most 14 | 52 to 24 (`walkHistory`, out of scope) |
| 43 | `packages/bank-mcp/src/tools/list-transactions.ts:176` handler of `registerListTransactions` | 4, new functions at most 7 | 43, entry removed |
| 41 | `packages/bank-mcp/src/tools/manage-accounts.ts:144` `planAction` | below 2, new functions at most 5 | 41, entry removed |

## Outcome

Outcome: ready
Authority: issue #217, the task of this run, which fixes the goal, the scope and the way to split and records "Approved by the owner on 2026-12-24 as the second of two pull requests". The approach is routine: splitting a function inside its file, as `AGENTS.md` (Code style) asks.
Assumptions, each probed 2026-12-24 at `68f2b84` in a scratch clone outside the repository, removed afterwards:
- The scores of the issue still hold: `pnpm run complexity` prints 73, 52, 43 and 41 at the places above.
- The split reaches the limit. A full prototype of all four gave the scores in the table; `tsc -b`, ESLint and `node scripts/complexity.mjs --check` passed with the lowered limits, and so did `tests/release/complexity.test.ts`, which compares each limit with the real highest score.
- Behaviour holds in the prototype: the tests of the two packages pass, among them the 32 new ones: 24 in `client.test.ts`, 3 in `template-check.test.ts`, 3 in `list-transactions.test.ts` and 2 in `ledger-tools.test.ts`.
- Which moved branches have no test, measured in two ways. V8 coverage of the packages' own tests shows branches that never run: in `checkWrite` the order of several overlap pairs; in `completeLogin` the failures of the QR poll, the expired and failed PIN poll, the missing certificate, and nearly every return of a superseded login. Changing the conditions of the bank functions one by one shows branches that run but whose result no test checks: in `checkWrite` a later template that fails, a message counted as checked, a pair counted once and a message that no template reads; in the handler of `list_transactions` a period with one bound; in `planAction` a provider without a source, a card whose identifier alone changes and a range of one day. In `completeLogin` the same holds for each condition of a certificate rejection, for the abort signal and for the log lines.
- The new tests describe today's behaviour: they pass on the unchanged code.
- The new tests are sharp: disabling each of the 11 checks for a superseded login in the prototype, and breaking each of the conditions named above, made at least one test fail each time.
Constraints:
- No behaviour change, no new dependency, no change of the limit or of how it is checked, no other function, and test code only for missing branches (issue #217).
- No limit is raised; each limit equals the highest score of its file, or the entry goes at 15 or less (issue #217; `openspec/specs/agent-verify-hooks/spec.md`, "Existing code is frozen at its score"). `packages/line-client/src/client.test.ts` is at its limit of 25, so the new tests must not raise that score.
- No Biome suppression comments (`AGENTS.md`, Code style).
- After a failed `./verify`, a changed test file or `biome.json` makes the next pass flagged (`AGENTS.md`, Agent hooks), so an expected failure is run with the single command, not with `./verify`.
- Structural changes update `docs/ARCHITECTURE.md`. This change moves nothing between files and keeps every exported name, so the text there stays true.
- Every task ends with a `Verify:` line; Conventional Commits; `./verify` after each step and `./verify task-end` before the pull request (`AGENTS.md`, `openspec/config.yaml`).

## Approach and alternatives

Private functions, or private methods of `LineClient`, in the same file. No material trade-off exists: new files would only add imports, and the issue asks for a split by responsibility, not for new modules.

## Key Decisions

- Owner, 2026-12-24, issue #217: "Approved by the owner on 2026-12-24 as the second of two pull requests. The remaining functions above 15 stay frozen at their limits."
- **Superseded logins.** A helper that awaits returns to its caller some microtasks later, and a newer `login()` can start in between. So `completeLogin` checks for it again after each helper, right before the next request or change of state. The helpers keep their own checks where they swallow an error, log or send another request.
- **One state per answer.** `list_transactions` reads the page, the totals, the revision and the token in one function without `async`, which keeps "no await after the page" true by construction.
- **First error wins.** Validation keeps its order in `list_transactions` and `manage_accounts`, because the order decides which field a caller sees refused.
- **Kept as it is:** after 10 expired PIN polls the login goes on to the token request and logs "PIN confirmed". It looks odd, but a behaviour change is out of scope; a new test records it.

## Work decisions

Design: detailed — two implementers could place the checks for a superseded login differently, and one placement changes behaviour.
Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning.
Execution: direct — four small refactorings with a proven split, all editing `biome.json`; no split passes the delegation test.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the four parts are independent, and a prototype proved the split of each.
- Reversible: holds — no requirement, data or configuration changes; reverting the commits undoes it.
- No staged review required: holds — no Ask or Stop row applies, and the owner asked for no staged review.

Re-check: holds
Batched review: 2 rounds, clean

## Decided without you

- Batched review, round 1: 0 critical, 2 high, 5 low, all accepted and fixed. High: the `unknown` rule of `checkWrite` and the conditions of a certificate rejection ran in tests without a check of their result; both have tests now. Low: abort signal, log lines, an exception missing in the design, two unchecked results, a line number.
- Batched review, round 2: 0 critical, 0 high, 3 low, all fixed: tests for three conditions of `planAction`, a note on the score of `waitForQrScan`, and the list of new tests in the proposal.
- Review mode `batch` (criteria).
- Re-check: holds
- Batched review: 2 rounds, clean
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for planning reviews (owner instruction: "Review rounds: 5")
- No delta spec (`skip_specs: true`): no requirement changes.
- The issue has no Start section; its goal, scope and criteria are the design input.
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for apply reviews, head review (owner instruction: "Review rounds: 5")
- Apply, whole-branch review: clean in 1 round, no finding.
- Executor: tasks were implemented from `plan.md` with `superpowers:executing-plans`; the progress ledger holds the review line only, the task ticks are in `tasks.md`.
- One `./verify` failed while the machine load was about 19 and passed on the same tree at the next run.

## Questions to the owner

None.

## Open Questions

None.
