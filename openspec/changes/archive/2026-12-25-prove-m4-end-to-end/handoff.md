# Handoff — prove-m4-end-to-end

## Change

- Change id: `prove-m4-end-to-end`
- Change folder: `openspec/changes/archive/2026-12-25-prove-m4-end-to-end/`
- Pull request: https://github.com/raidenyn/line-mcp/pull/246

## State

- Current task: `none — change complete`; verified and archived, the pull request is open
- Head commit: see `git log` of `fix/237-prove-m4-with-a-fresh-agent-from-first-u`
- Tasks: `5` of `5` complete

## Verified

- `pnpm exec vitest run packages/server/src/skills.test.ts packages/server/src/composition.test.ts packages/bank-mcp/src/register-tools.test.ts` — 60 passed
- `pnpm exec vitest run tests/smoke/mock-line-contract.test.ts tests/smoke/process-harness.test.ts` — 78 passed
- Skill trial `end-to-end` — five runs, the fifth passed with the owner's acceptance of one wording, `trial.md`

- `./verify task-end` at `0718b02` — passed
- `pnpm run verify:all` at `0718b02` — passed: 2533 tests with `ledger-rollback.test.ts`, 8 of the Docker smoke test, 7 of the
  packed artifact check

## Search for old numbers and names

Acceptance criterion 3, over `README.md`, `AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/RELEASING.md`, `packages`, `.github`,
`Dockerfile`, `docker-compose.yml`, `openspec/specs` and `tests`:

```bash
git grep -nEiw '(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|[0-9]+) ((bank|messenger|composed|tool|bank/ledger|MCP) )*(tools|guides|resources|skills)|(ten|fourteen|five) \((composed|standalone)' -- <paths>
git grep -nE 'get_transactions|summarize_transactions' -- README.md AGENTS.md docs/ARCHITECTURE.md docs/RELEASING.md 'packages/*/docs' .github
```

Result: every count is right (fourteen tools composed, five messenger, nine bank, fourteen guides and one overview, four skills in
the index and `expense-ledger` beside them). The one wrong count, "ten (composed)" in `docs/RELEASING.md`, is fourteen now. The
removed tools are named only as removed, in `README.md` and `docs/ARCHITECTURE.md`.

## Remaining

- The head review's line in the pull request, ready for review, the owner's approving review and the merge. The whole-branch
  review ended after three rounds with no critical or high finding.

## Risks

- The entry "the component Agent skills" in the RFC's Amendments waits for the owner's approving review of the pull request.

## Text for the pull request

Closes raidenyn/line-mcp#237

The proof of M4: the four skills take a fresh agent from the first question to a weekly report, and the texts, tests and documents
are ready for the single release.

**The owner's approving review is needed**: it accepts the entry "the component Agent skills" in the RFC's Amendments. Auto-merge
stays off until then. No release is dispatched; only the owner does that.

### Acceptance criteria

1. **The way of a new owner.** Skill trial `end-to-end`, Claude Code 2.1.355 on `claude-opus-5-6`, mock data: four sessions, nine
   requests (first question and offer; set-up; next day with an unknown merchant and a corrected amount; weekly report while LINE
   cannot be read). Passed in the fifth run; requests, calls, figures, state of the ledger and the failures of the earlier runs
   are in `trial.md` of `openspec/changes/prove-m4-end-to-end`.
2. **Skills and images.** `composition.test.ts` holds that `line://skills` names the four skills, `skills.test.ts` that each text
   passes the Skill check and that each bank tool is called in a skill, `docker-smoke.test.ts` that only the composed image serves them.
3. **Documents.** README has the skills and the install; the counts are searched (`handoff.md`), one was wrong
   (`docs/RELEASING.md`); the RFC's Amendments have both live assumptions.
4. **No change of behaviour beside the skills.** `verify:all`, with `ledger-rollback.test.ts`.
5. **Standard checks.** `./verify task-end` and `pnpm run verify:all`; results in `handoff.md`.

### Changed

Texts of the four skills and of the guide of `sample_messages`; the trial helper (scenario `end-to-end`, the cards in the printed
state) and the LINE mock (`replaces`); three tests made stricter; README, `docs/ARCHITECTURE.md`, `docs/RELEASING.md`, the RFC's
Amendments. No code of a package, no tool, no dependency.

### What the reading of the skills found

| Found | What changed |
|---|---|
| How a row is worded stood in `daily-report` and `period-report` | in "Report wording", which both name |
| "No yes" stood twice | stays in `daily-report`; `identify-merchant` says to store nothing before the owner confirmed it |
| "A day alone is a day in UTC" stood twice | in the guide of `sample_messages` |
| "One merchant in one message" contradicted the skills that send for several | one at a time only when the agent works alone |
| A wrong row in a period report led nowhere | names `daily-report` |
| The set-up asked for numbers that no tool gives | copies `newly_read.count` and `messages_checked`, no number of payments |

The trial led to three more changes: the first message of `on-board-owner` has all four questions; "Report wording" says that a
count is copied too, and `on-board-owner` names that point; `identify-merchant` no longer asks for the number of other payments.

### Differences from the task

- The 24-hour criterion of #236 was not met as written: the owner ended the wait early. The results of both live assumptions are
  in the Amendments on `main`.
- The branch is `fix/…`, as the run named it, where the task says `feat/<topic>`.
- The recorded run states two numbers that no answer has, in one sentence of turn 2 about things that it names. The plan counts
  that as a failed run; the owner accepted it on 2026-12-25 as no figure.
- "Report wording" asks for more than the spec requirement of the set-up: no count of any kind that no answer has, not only of
  messages. No spec requirement was changed for it.

### Release

The served texts change, so the title is a `fix`. For the single release of M4: only the owner dispatches `release.yml`.
