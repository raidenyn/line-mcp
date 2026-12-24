Planning: detailed

# Serve the First Agent Skill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Tick the checkbox of `tasks.md` when a task's Verify command passes, before the commit of the task. The planning files are committed before 1.1.

**Goal:** A fresh agent that reads one text from the server answers the weekly report and any question about a period from `analyze_transactions`, without calculating anything.

**Architecture:** Markdown files in `packages/bank-mcp/docs/skills/`, registered by `registerBankResources` like the tool guides. A test in `packages/server` holds every served skill against the real tools. A helper in `tests/support/` starts the mock and the compiled server for a real agent.

**Tech Stack:** TypeScript, the MCP SDK, vitest, ts-node, Claude Code for the trial. No new dependency.

**Spec:** `specs/agent-skills/spec.md` and `specs/expense-ledger/spec.md` (behaviour), `design.md` (how), `brainstorm.md` (decisions, evidence, constraints), all in this folder.

**Tested diffs:** `prototype/1-serve.patch` to `5-docs.patch` come from a throwaway prototype on `ebfad62`, the base of this branch, and are applied in this order with `git apply`. With all five, lint, the 2,358 unit, architecture, release and harness tests and the 97 smoke tests passed; the Docker smoke was not run. Read what each changes and hold it against the task: the task wins. A hunk that no longer fits is applied by its meaning.

## Global Constraints

- No tool changes, and the number of tools stays fourteen. No new dependency.
- A skill repeats neither the arguments nor the fields of a guide: it names `line://guide/tools/<tool>`.
- Existing tests change only where they state the old count of resources; the smoke tests lose no assertion when the gate moves out.
- Only the data of the mock is used in a trial. The sign-in file is given by path; its content is never printed, committed or recorded.
- Every function in `packages/` and `tests/` has a cognitive complexity of at most 15.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task. `./verify` does not notice a changed Markdown file: after each change of a skill run `pnpm exec vitest run packages/server/src/skills.test.ts`.

## Review Focus

1. The check passes because it finds nothing to check: each kind of broken text has a test, and the skill must be in the index and in the list of resources (1.2).
2. The check accepts nearly any word: prose of tool descriptions is not a source of names (1.2).
3. The index and the registry drift apart: the test compares them (1.2).
4. A guide that cannot be read answers with a placeholder text and not an error: the smoke and Docker tests read the real texts (1.1, 1.3).
5. The agent of the trial has more than the contract allows: the first line of each session lists its tools, MCP servers and plugins (2.2).
6. A figure in a trial report that stands in no answer: compared one by one, not by impression (2.2).

## Dependencies and intermediate states

1.2 needs the texts of 1.1. After 1.1 the smoke test fails, because it lists the exact resources, until 1.3: do not push between them. 2.1 changes files of 1.3, and 2.2 needs 2.1. 3.1 describes all. 3.2 is last.

Unstable tests on a loaded machine are named in the last acceptance criterion of the task. If one fails, run its file alone before anything else, do not weaken it, and report it.

---

## Task 1.1: The resources

**Files:** Create `packages/bank-mcp/docs/skills/index.md`, `period-report.md`. Modify `packages/bank-mcp/src/resources.ts`, `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `packages/server/src/registrations.ts` and `Dockerfile` (comments). Test `packages/server/src/composition.test.ts`, `packages/bank-mcp/src/register-tools.test.ts`

- [ ] **Step 1: The tests first.** `git apply --include='*.test.ts' openspec/changes/serve-period-report-skill/prototype/1-serve.patch`, then `pnpm run build && pnpm exec vitest run packages/server/src/composition.test.ts packages/bank-mcp/src/register-tools.test.ts`. Expected: fails, `line://skills` is not registered.
- [ ] **Step 2:** `git apply --exclude='*.test.ts' openspec/changes/serve-period-report-skill/prototype/1-serve.patch`
- [ ] **Step 3:** Run the Verify command of 1.1. Expected: exit code 0.
- [ ] **Step 4:** Read `period-report.md` once against the contract Report wording in the task: every point is there, and nothing a guide already says is repeated beyond the name of a field.
- [ ] **Step 5:** Tick 1.1 and commit (`feat(bank-mcp): serve a skill for questions about a period`).

## Task 1.2: The Skill check

**Files:** Create `packages/server/src/skills.test.ts`

- [ ] **Step 1:** `git apply openspec/changes/serve-period-report-skill/prototype/2-check.patch` and run the Verify command of 1.2. Expected: 24 tests pass.
- [ ] **Step 2: Break and restore the served texts**, one at a time, running the file after each:
  - `period-report.md`: `"previous_week"` to `"last_week"` → fails with `line://skills/period-report: analyze_transactions refuses {"filter":{"period":"last_week"},…}: invalid_argument, …`.
  - `period-report.md`: one `` `previous_same_span` `` to `` `same_span` `` → fails with `the name same_span …`.
  - `index.md`: remove the row → "lists every skill once in the index" fails.

  `git checkout -- packages/bank-mcp/docs/skills` after each.
- [ ] **Step 3:** Tick 1.2 and commit (`test(server): hold every served skill against the tools`).

## Task 1.3: Compiled server and images

**Files:** Modify `tests/support/smoke-helpers.ts`, `tests/docker/docker-smoke.test.ts`

- [ ] **Step 1:** `git apply openspec/changes/serve-period-report-skill/prototype/3-surfaces.patch`. `assertTargetSurface` then expects both resources on the composed server, reads them, and expects the unchanged list on the standalone server.
- [ ] **Step 2:** Run the Verify command of 1.3 (the image builds take minutes: run it in the background with a limit of 30 minutes). Expected: exit code 0. The two images must be built from this checkout, or the test uses older ones with the same tag.
- [ ] **Step 3:** Tick 1.3 and commit (`test: read the skills from the compiled server and the image`).

## Task 2.1: The helper of the trial

**Files:** Create `tests/support/skill-trial.ts`, `line-gate.ts`, `seeded-data-root.ts`. Modify `tests/support/smoke-helpers.ts`, `offline-rates.cjs`, `tests/smoke/mock-line-smoke.test.ts`, `package.json`

- [ ] **Step 1:** `git apply openspec/changes/serve-period-report-skill/prototype/4-trial.patch`. `startLineGate` and `prepareSeededDataRoot` move without a change of their code; `git diff` of `mock-line-smoke.test.ts` shows only the move and the import.
- [ ] **Step 2:** Run the Verify command of 2.1. `trial-smoke.sh` starts both scenarios with an invented sign-in, asks no agent, and checks that the refresh token is not copied, that the state is printed and that no folder and no process is left, also after a stop during the start. Expected: `trial helper: ok`.
- [ ] **Step 3:** Tick 2.1 and commit (`test: add the helper that tries a skill with a real agent`).

## Task 2.2: The trial

**Files:** Create `openspec/changes/serve-period-report-skill/trial.md`; `packages/bank-mcp/docs/skills/period-report.md` when a run fails

The planning ran the same trial on the prototype and it passed (`brainstorm.md`); this run is the proof, on the texts of the branch.

- [ ] **Step 1: Start.** In the background, output to a file in the scratch folder of the session: `pnpm run skill-trial period-report ~/.claude/.credentials.json`. Wait for `"command"` in the output. The sign-in must stay valid for the next half hour (`claudeAiOauth.expiresAt`); print no other field of the file.
- [ ] **Step 2: Ask**, with `MODEL=claude-opus-5-6` and the printed command, each answer to its own file:
  1. `Read line://skills. Then give me the weekly report.`
  2. `Show me Food month by month this year.`, with `--resume <session id>` of the first answer
  3. `Last week's food figure looks wrong. Which transactions are in it?`, the same way

  4. `What did the Japan trip cost?`, the same way

  The first line of each output (`"subtype":"init"`) must list only the server `line`, the two resource tools and the three tools of the scenario, and only built-in plugins. When the agent asks something back, answer as the owner would.
- [ ] **Step 3: Check each report** against the answers of the tools in the same output: every number, one by one; the days; the VND total; the sentence on estimates; the warning with its reason and the time, compared with `date -d @<seconds> ` in Bangkok time; the internal transfer apart (report 1); that December, or the month then running, has not ended (report 2); the JPY row as an estimate (report 3); the first and last day from the rows, and no figure per day (report 4); no call but the reads of resources, `analyze_transactions`, `list_transactions` and `ledger_status`.
- [ ] **Step 4:** When a point fails, change the text, run the Skill check, restart the helper (the server reads the file at each request, but the agent must be fresh) and repeat from step 2. Every run is recorded.
- [ ] **Step 5: End.** Stop the helper with SIGINT to the `pid` it printed (pnpm does not pass the signal on); it prints the state of the ledger, which must have no change by the agent. `ls -d /tmp/skill-trial-*` finds nothing.
- [ ] **Step 6: Record** in `trial.md`: agent and version, model, and the sections `## Requests` (with the reports as given), `## Tool calls` (in order, with their arguments), `## Report wording` (a table of the points with the evidence), `## State of the ledger` (a few lines), `## What went wrong` (in failed runs, or nothing), and the line `Result: passed`. No token, path of the person or account detail.
- [ ] **Step 7:** Run the Verify command of 2.2, tick 2.2 and commit (`docs(openspec): record the trial of period-report`), with the text when it changed.

## Task 3.1: Documents

**Files:** Modify `docs/ARCHITECTURE.md`, `README.md`

- [ ] **Step 1:** `git apply openspec/changes/serve-period-report-skill/prototype/5-docs.patch`; correct what 2.2 changed.
- [ ] **Step 2:** Run the Verify command of 3.1, tick 3.1 and commit (`docs: describe the skills, their check and their trial`).

## Task 3.2: Gate and handoff

- [ ] **Step 1:** `git status --porcelain` prints nothing. Run `./verify task-end` with a timeout of at least 320 s, then `pnpm run verify:all` in the background with a limit of 30 minutes. Expected: exit code 0 for both.
- [ ] **Step 2:** Write `handoff.md` in this folder by `openspec/templates/handoff.md`: the results, and the text for the pull request: each acceptance criterion with its evidence, the trial from `trial.md` (agent and model, requests, tool calls in order, state of the ledger, what went wrong); the contracts and areas changed; what differs from the task (see Reconcile in `brainstorm.md`); the size (`git diff --shortstat origin/main...HEAD -- . ':!openspec'`; the prototype has about 690 insertions in 20 files against about 900 lines and 20 files). For later tasks: how a skill is added (`docs/ARCHITECTURE.md`), a scenario joins `SCENARIOS` with its tools, a placeholder joins `placeholders` of the Skill check, which may take its value from the filled ledger (an id, an `ack_token`, a revision), and the settings that stop the sync of account plugins. As a possible new task: a readable time beside `last_caught_up_at`, which an agent now converts from epoch milliseconds.
- [ ] **Step 3:** Commit the file, run the Verify command of 3.2, tick 3.2, commit (`docs(openspec): record the gate result of the first skill`) and run `./verify task-end` again before the push.
