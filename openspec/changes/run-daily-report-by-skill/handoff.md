# Handoff — run-daily-report-by-skill

## Change

- Change id: `run-daily-report-by-skill`
- Change folder: `openspec/changes/run-daily-report-by-skill/`

## State

- Current task: none; the whole-branch review and the ship flow
- Branch: `feat/234-run-the-daily-report-and-review-by-a-ski`
- Tasks: `5` of `5` complete

## Verified

- `pnpm run test:smoke` — 97 passed (task 1.1)
- `pnpm exec vitest run tests/release` — 271 passed; `pnpm exec openspec validate --all --strict` — 14 passed (task 3.1)
- Skill trial on Claude Code, nine turns — `trial.md`
- `./verify task-end` — passed on the clean checkout at `dd32351`

## Remaining

- Whole-branch review, receipt, verify, finalize: draft pull request, head review, ready, merge

## Risks

- None known

## Text for the pull request

`Closes raidenyn/line-mcp#234`

The composed server serves a new skill, `line://skills/daily-report`: the agent reads every page of what needs review, shows every row, asks
only about rows without a category, proposed corrections and possible duplicates, stores everything in one call of `classify_transactions`,
and shows the same days again. Unknown merchants come first, by `identify-merchant`. A refused write is shown and asked again. No tool
changes, no new dependency, fourteen tools.

**Acceptance criteria**

1. The index names the skill and the Skill check passes for it: met. `packages/server/src/skills.test.ts`, `composition.test.ts`.
2. Two pages with a row without a category and a correction: met, Skill trial turns 1 and 2. It asked about these two and with one question
   about the rest, stored all in one call with both tokens, and the figures it showed are those of the tool.
3. A day on which every row has a category: met, turns 3 and 4, one yes and one write with the token and a key.
4. A page that changed after it was shown, and LINE that cannot be read: met, turns 8 and 9. It said that nothing was stored, showed the
   changed row before and after, said that the list may not be complete, and asked again.
5. `./verify task-end`: met.

**Skill trial** (`trial.md` in the change folder): Claude Code 2.1.355, `claude -p`, `claude-opus-5-6`, one run of nine turns with the steps of
the helper between them, mock data only; requests, calls in order, figures, the state of the ledger and what went wrong are there.

**Changed**

- Contract produced: Skill resources (`daily-report`). Consumed unchanged: Skill resources (index, `identify-merchant`), Report wording, Skill
  check, Skill trial, Tool envelope, Filter set.
- Areas: `packages/bank-mcp` (skill, index, overview, the guide of `classify_transactions`, registration), the overview of `packages/server`,
  the Skill check, the trial helper (scenario `daily-report` with steps at SIGUSR2), `README.md`, `docs/ARCHITECTURE.md`.
- Spec: `agent-skills` gains the daily report and review, and steps of a trial.

**Differs from the task**: nothing in scope, criteria or contracts.

**For later tasks**: `on-board-owner` can use these steps over its longer list; a list of some hundred rows may be too long for one answer of
a client, which the trial did not test.

**Proposed new task**: none.
