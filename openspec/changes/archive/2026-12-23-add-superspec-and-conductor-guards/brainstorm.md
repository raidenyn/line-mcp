## Design Summary

Add the last two harness tools of release v5.0.0: `superspec-guards` (its files came in with the Superspec migration
commit on this branch) and `conductor-guards`. Turn on the rules and the turn-end stops this repository uses, check both
copies in CI, and state the new behaviour in the specs and the documentation.

## Outcome

Outcome: ready
Authority: owner decision, recorded under Key Decisions; the input is raidenyn/agentic-development-skills#22, Part 2.
Assumptions:
- The conductor stop never holds a session outside a conductor run — `agent-harness-conductor-guards` skill: "A checkout with no mark is never held"; only `task-run` writes the mark.
- The head review gate leaves pull requests without an OpenSpec change alone — the skill's `references/head-review.md`: "Any other PR passes with a notice".
- The finalize stop needs no second rule — `.agents/hooked-rules/superspec-reminder.md` already lists `superspec-finalize-pending`, and the shipped `superspec-finalize` rule lists the same stop.
Constraints:
- Copies come from the published release and are never edited — `.agents/harness/hooked-rules/rules/harness-read-only.md`.
- `AGENTS.md` holds at most 200 lines — `instruction-files` settings in `.agents/harness.json`.
- Every task has a `Verify:` line — `openspec/config.yaml`.
- A structural change updates `docs/ARCHITECTURE.md` in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.

## Approach and alternatives

Install the tool with its own installer and enable shipped rules by name, as the first six tools were. There is no
second approach: a repository copy of a shipped rule would drift from the release.

## Key Decisions

- 2026-12-23, the owner on the reconcile table, which lists the guards and `head-review-ready` for pull requests that touch `openspec/changes/`: "I agree to the table and all losses, go ahead".
- 2026-12-23, the owner chose "Yes, all of them" for the placement of the Superspec rules and "Yes, approval merges" for auto-merge.
- Enabled: rules `conductor-run` and `head-review-ready`, stop `conductor-phase-open`. Not enabled: `superspec-finalize`, because the reminder file has the same stop; its text is more general, and the closing line of `tasks.md` carries the rest.

## Work decisions

Design: inline — the settings are named by the release, so two implementers cannot diverge.
Planning: detailed — the decision policy has no tasks-only row.
Execution: direct — the tasks edit the same few files, so nothing can be split.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — no early decision that later work builds on.
- Reversible: holds — the tool's documented removal deletes a folder and its settings.
- No staged review required: holds — no policy row marks the planned work Ask or Stop.
Re-check: holds
Re-check: holds (apply)
Batched review: 3 rounds, clean

## Decided without you

- Review mode: `batch`.
- Re-check: holds
- Re-check: holds (apply)
- Batched review: 3 rounds, clean
- No `head-review` CI workflow: the agreed table does not have it, and `main` already drops an approval when a new commit is pushed. The gate for agents is on.
- Review round 1: 1 high (the finalize stop needs the receipt, not the ticks) and 3 low, all fixed. Round 2: 1 high (the plan missed the round 1 fixes) and 1 low, both fixed. Round 3: 1 low, fixed.
- `tests/release/npm-sweep.test.ts` exempts the reminder rule: an unchanged template whose pattern must match legacy commands.
- Apply, whole-branch review round 1: 2 high (that test; the spec ignored the reminder's one-time denial) and 2 low, all fixed. Round 2: 1 high (when the reminder denies) and 1 low, both fixed.
- Apply, whole-branch review round 3: 1 low, open: `docs/ARCHITECTURE.md` leaves out that a compaction resets the reminder; fixed with the head review.
- The shipped rule `superspec-finalize` stays off; the reminder file has the same stop.
- Head review: 1 round, 2 low, both fixed (this wording; a count in `retrospective.md`).

## Open Questions

None.
