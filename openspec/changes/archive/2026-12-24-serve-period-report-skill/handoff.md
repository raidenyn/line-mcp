# Handoff — serve-period-report-skill

## Change

- Change id: `serve-period-report-skill`
- Change folder: `openspec/changes/archive/2026-12-24-serve-period-report-skill/`

## State

- Current task: `none — all tasks complete; archived, pull request https://github.com/raidenyn/line-mcp/pull/238`
- Branch: `feat/231-answer-period-questions-with-a-skill-the`; the head review fixes follow the archive
- Tasks: `7` of `7` complete

## Verified

On the committed, clean checkout at `3e81fed`:

- `./verify task-end` — passed
- `pnpm run verify:all` — passed: 2455 tests of `verify`, 8 Docker smoke tests, 7 packed-artifact tests
- `bash openspec/changes/serve-period-report-skill/prototype/trial-smoke.sh` — `trial helper: ok` (task 2.1)
- Skill trial with claude-opus-5-6 — passed, `trial.md`

## Remaining

- Head review, ready, merge of the pull request. The verify of the final apply tree is in `verify.md`.

## Risks

- none known

## Text for the pull request

`Closes raidenyn/line-mcp#231`

The composed server serves the skill index `line://skills` and the skill `line://skills/period-report`, which answers the weekly report and any
question about a period from `analyze_transactions` without calculating. No tool changes, no new dependency, fourteen tools.

**Acceptance criteria**

1. Resources on the composed server only: met. `composition.test.ts`, `register-tools.test.ts`, the smoke test, and `docker-smoke.test.ts` for the
   image.
2. A wrong call, name or address fails with the skill and the word: met. `packages/server/src/skills.test.ts`, 28 tests, one broken text per kind;
   the texts as delivered pass.
3. A fresh agent with an outage and an unvalued amount copies every figure and follows Report wording: met, by the Skill trial below.
4. `./verify task-end` and `pnpm run verify:all`: met.

**Skill trial** (`trial.md` in the change folder)

- Agent: Claude Code 2.1.355, `claude -p`, model `claude-opus-5-6`; the trial server as its only MCP server.
- Requests: the weekly report; Food month by month this year; which transactions are in last week's Food figure; what the Japan trip cost.
- Tool calls in order: read `line://skills`, the skill and the guide of `analyze_transactions`; `analyze_transactions` (previous week by category);
  `analyze_transactions` (Food by month); `list_transactions` (Food rows of the week); `analyze_transactions` (tag Japan), read the guide of
  `manage_categories`, `list_transactions` (tag Japan by date).
- State of the ledger: unchanged by the agent.
- What went wrong: report 2 said "most of it in November" for the largest month, 41.3% of the year; the figures were right.

**Deferred from the whole-branch review (low)**

- "Name what has no value" says unvalued transactions are counted, but `unvalued` also holds left-out ones.
- The trial helper reads the sign-in file only after the servers run, and a parse error of a broken file could quote its content.

**Changed**

- Contracts produced: Skill resources, Skill check, Skill trial, Report wording. Consumed unchanged: Tool envelope, Filter set.
- Areas: `packages/bank-mcp` (texts and their registration), both guide overviews, the Skill check, test support (helper, gate, seeded data
  root), `docs/ARCHITECTURE.md`, `README.md`, and comments in `Dockerfile` and `registrations.ts`.
- Spec: new capability `agent-skills`; `expense-ledger` now counts the resources as overview, fourteen guides and the skills.

**Differs from the task**: nothing in scope, criteria or contracts. Two starting points have more places than named: comments of `Dockerfile` and
`registrations.ts` also counted the resources, and `composition.test.ts` also counts them in "names no removed tool".

**Size**: 693 insertions and 80 deletions in 20 files, outside `openspec/` (estimate: about 900 lines, 20 files).

**For later tasks**: `docs/ARCHITECTURE.md` says how to add a skill. A scenario joins `SCENARIOS` with its tools; a placeholder joins `placeholders`
of the Skill check and may take its value from the filled ledger. A trial must switch off the sync of the account's plugins and skills, which the
printed command does.

**Proposed new task**: a readable time beside `last_caught_up_at`, which an agent now converts from epoch milliseconds.
