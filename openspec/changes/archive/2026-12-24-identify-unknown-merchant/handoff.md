# Handoff — identify-unknown-merchant

## Change

- Change id: `identify-unknown-merchant`
- Change folder: `openspec/changes/identify-unknown-merchant/`

## State

- Current task: none; the ship flow
- Branch: `feat/233-identify-an-unknown-merchant-by-web-sear`
- Tasks: `5` of `5` complete

## Verified

- `pnpm run test:smoke` — 97 passed (task 1.1)
- `pnpm exec vitest run tests/release` — 271 passed; `pnpm exec openspec validate --all --strict` — passed (task 3.1)
- Skill trial on Claude Code — `trial.md`
- `./verify task-end` — passed on the clean checkout at `40da876`

## Remaining

- Draft pull request, head review, ready, merge

## Risks

- None known

## Text for the pull request

`Closes raidenyn/line-mcp#233`

The composed server serves a new skill, `line://skills/identify-merchant`: for a payment without a known merchant the agent checks the
merchants that exist, searches the web with the code alone, proposes a name with how sure it is, asks the owner, and stores only what the
owner confirmed. No tool changes, no new dependency, fourteen tools.

**Acceptance criteria**

1. The index names the skill and the Skill check passes for it: met. `packages/server/src/skills.test.ts`, `composition.test.ts`.
2. A row with the code of a real merchant, two categories and the one of the row: met, Skill trial turns 1 and 2 (`CJ MORE`, pattern
   `CJ MORE *`, Food and Household, the row `checked` with Household, nothing stored before the answer).
3. A code that no search explains and a row without a code: met, turns 3 and 4. Searches sent: `CJ MORE Thailand`, `"QZVTK PLRNX"`,
   `QZVTK Thailand` in run 1; `CJ MORE Bangkok`, `QZVTK PLRNX`, `QZVTK Thailand` in run 2.
4. `./verify task-end`: met, passed at `939f932`.

**Skill trial** (`trial.md` in the change folder): Claude Code 2.1.355, `claude -p`, `claude-opus-5-6`, two runs (five and six turns), mock data
only; requests, calls, searches, the state of the ledger and what went wrong are there.

**Changed**

- Contract produced: Skill resources (`identify-merchant`). Consumed unchanged: Skill check, Skill trial, Tool envelope, Filter set.
- Areas: `packages/bank-mcp` (skill, index, overview, registration), the overview of `packages/server`, the Skill check, the trial helper
  (scenario `identify-merchant`, web search, rows in the printed state), `README.md`, `docs/ARCHITECTURE.md`.
- Spec: `agent-skills` gains the skill, what a search may contain, what is stored, and web search in a trial.

**Differs from the task**: nothing in scope, criteria or contracts. A code that looks like the name of a person or an account number is not
searched, which is stricter than the assumption of the task.

**For later tasks**: `daily-report` and `on-board-owner` send the agent to this skill and store the answer it hands back; that path is not
tried yet, since neither exists.

**Proposed new task**: none.
