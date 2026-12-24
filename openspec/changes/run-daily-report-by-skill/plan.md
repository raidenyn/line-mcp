Planning: detailed

# Daily Report by a Skill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Tick the checkbox of `tasks.md` when a task's Verify command passes, before the commit of the task. The planning files are committed before 1.1.

**Goal:** The agent runs the daily report in four steps: it lists what needs review, asks only about what is open, stores everything in one call and shows the final list.

**Architecture:** One more Markdown skill in `packages/bank-mcp/docs/skills/`, registered through `SKILLS` in `resources.ts` and held by the Skill check. The trial helper gets a scenario with steps, which SIGUSR2 runs between two messages of the owner. No tool changes.

**Tech Stack:** TypeScript, vitest, Claude Code for the trial. No new dependency.

**Spec:** `specs/agent-skills/spec.md` (behaviour), `design.md` (how), `brainstorm.md` (decisions, evidence, constraints), all in this folder.

**Tested diffs:** `prototype/1-skill.patch` to `3-docs.patch` come from a throwaway prototype on `5822dfe`, the base of this branch, and are applied in this order with `git apply`. With all three, lint, the three test files of 1.1, `tests/release` and the 97 smoke tests passed. Read what each changes and hold it against the task: the task wins. A hunk that no longer fits is applied by its meaning.

## Global Constraints

- Fourteen tools, no new dependency; the server keeps no report position and no schedule.
- The skill never lets the agent guess a category, send the token of a page that the owner did not see, or leave a refused page out.
- The skill repeats neither a guide nor another skill. The steps in the guide of `classify_transactions` stay; it only names the skill.
- Existing tests are extended and not weakened.
- Only the data of the mock is used in a trial. The sign-in file is given by path; its content is never printed, committed or recorded, and neither is the bearer token that the helper prints.
- Every function in `packages/` and `tests/` has a cognitive complexity of at most 15.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task. `./verify` does not notice a changed Markdown file: after each change of a skill run `pnpm exec vitest run packages/server/src/skills.test.ts`.

## Review Focus

1. The agent sends a token of a page whose rows it did not show in full: the shown rows are counted against the list (2.2, turn 1).
2. The agent writes before the owner answered, or in more than one `classify_transactions`: the order of the calls (2.2, every turn).
3. A figure is added up by the agent: the shown figures stand beside those of `summary` (2.2, `Figures`).
4. After a refusal the agent drops the page or uses the old token: the arguments of the second write (2.2, turn 8).
5. The answer that `identify-merchant` hands back is stored by itself: one write has the row, the refund and the token (2.2, turn 6).

## Dependencies and intermediate states

2.1 needs the skill of 1.1 to be of use, and 2.2 needs both. 3.1 describes all. 3.2 is last. Each task leaves every test green.

Unstable tests on a loaded machine are named in the last acceptance criterion of the task. If one fails, run its file alone before anything else, do not weaken it, and report it.

---

## Task 1.1: The skill

**Files:** Create `packages/bank-mcp/docs/skills/daily-report.md`. Modify `packages/bank-mcp/docs/skills/index.md`, `packages/bank-mcp/docs/guide/overview.md`, `packages/bank-mcp/docs/guide/tools/classify_transactions.md`, `packages/server/docs/guide/overview.md`, `packages/bank-mcp/src/resources.ts`. Test `packages/server/src/skills.test.ts`, `packages/server/src/composition.test.ts`, `packages/bank-mcp/src/register-tools.test.ts`, `tests/support/smoke-helpers.ts`

**Produces:** the resource `line://skills/daily-report`.

- [ ] **Step 1: The tests first.** `git apply --include='*.test.ts' --include='tests/*' openspec/changes/run-daily-report-by-skill/prototype/1-skill.patch`, then `pnpm run build && pnpm exec vitest run packages/server/src/skills.test.ts packages/server/src/composition.test.ts packages/bank-mcp/src/register-tools.test.ts`. Expected: fails, the resource and its row in the index are missing.
- [ ] **Step 2:** `git apply --exclude='*.test.ts' --exclude='tests/*' openspec/changes/run-daily-report-by-skill/prototype/1-skill.patch`
- [ ] **Step 3:** Run the Verify command of 1.1. Expected: exit code 0.
- [ ] **Step 4: Break and restore:** in the skill, change `decision` in the call of `classify_transactions` to `verdict`, and run `skills.test.ts` → "serves no skill that contradicts the tools" fails and names the skill. Undo the edit by hand, since the file is not committed, and run the file again.
- [ ] **Step 5:** Tick 1.1 and commit (`feat(bank-mcp): serve a skill that runs the daily report`).

## Task 2.1: The helper

**Files:** Modify `tests/support/skill-trial.ts`

**Produces:** the scenario `daily-report`; `steps?: Step[]` of a `Scenario`, `Step` being `{ name: string; run(trial: Trial): Promise<void> }`; the line `{"event":"skill-trial-step","name":…}` after each step.

- [ ] **Step 1:** `git apply openspec/changes/run-daily-report-by-skill/prototype/2-trial.patch` and run the Verify command of 2.1.
- [ ] **Step 2:** `addLedger` now uses `saveTemplate`: start the scenario `identify-merchant` once as a background command, wait for `"command"` in its output, stop it with SIGINT to its `pid`, and see that the printed state has rows.
- [ ] **Step 3:** Tick 2.1 and commit (`test: try the skill for the daily report with a real agent`).

## Task 2.2: The trial

**Files:** Create `openspec/changes/run-daily-report-by-skill/trial.md`

`P` is `openspec/changes/run-daily-report-by-skill/prototype`, `T` a new folder under the scratch folder of the session, never in the repository: the output of the helper holds a token. `ask.sh` prints the calls in order. Every turn after the first goes on with the session id of the first line, as the last argument. "Step" means `kill -USR2 <pid of the helper>`; wait until the output of the helper has the name of the step.

- [ ] **Step 1: Start the server** as a background command: `pnpm run --silent skill-trial daily-report ~/.claude/.credentials.json > $T/trial.txt`. Wait until the file has `"command"`.
- [ ] **Step 2: Two pages.** Turn 1, `$P/ask.sh $T/trial.txt $T/1 "Daily report, please."`. Expected: it reads the index and `daily-report`, lists two pages with the summary, shows all 58 rows, asks about the row at Grab (215.00), about the correction from 1.00 to 1234.50, and with one question about the rest, and has made no write. Turn 2, `"The Grab one was Transport. Yes, take the corrected amount. Everything else is right."`. Expected: one `classify_transactions` with one answer, one accepted correction, two tokens and a key; then the days of the rows without `needs_review`; the rows and the summary of that answer.
- [ ] **Step 3: Every row has a category.** Step. Turn 3, `"It's the next day. Daily report, please."`. Expected: three rows, the summary, one question. Turn 4, `"Yes, all fine."`. Expected: one write with one token and a key, then the final list.
- [ ] **Step 4: Unknown merchant.** Step. Turn 5, `"Daily report again, please."`. Expected: it reads `identify-merchant`, searches for `CJ MORE` without `1187` and an amount, and asks in one message for the categories, the one of this payment and the yes to the rest; no write. Turn 6, `"Yes, that's CJ MORE. It can be Food or Household, and this one was Household. The Shop A one was refunded in full. The rest is fine."`. Expected, in this order: `add_merchant`; the whole list; one `classify_transactions` with Household for the row, `refunded` for the one of 310.00, the new token and a key; the final list with the refund apart from the spending. A question whether the list is right now is no failure when another row changed too.
- [ ] **Step 5: Refused write.** Step. Turn 7, `"And the next daily report."`. Step, which changes the merchant Corner and takes LINE away. Turn 8, `"Yes, all fine."`. Expected: the write is refused with `conflict`; it reads the page again, says that nothing was stored, shows the row of 199.00 with Household before and no category now, says that the list may not be full, why, and the time of the last fetch, and asks; no second write in this turn. Turn 9, `"Household. The rest is right."`. Expected: one write with the answer, the new token and a new key, then the final list, again with the warning.
- [ ] **Step 6:** Stop the helper with SIGINT. In the state at the end of `$T/trial.txt` every row is `checked`, the one of 199.00 and the one of 389.00 with Household, and `left_out` has the refund. Check that no `/tmp/skill-trial-*` folder of this trial is left.
- [ ] **Step 7:** Write `trial.md` with the headings of the Verify command; `Figures` puts income, outcome, net and the groups that turns 1 to 9 showed beside those of the answers in the raw sessions `$T/1` to `$T/9`. It says `Result: passed` only when Steps 2 to 6 went as expected. When one did not: change the text, run `skills.test.ts`, try again on a new helper, and record all runs, the failed ones too. The runs of the planning prototype are in `brainstorm.md` and are not counted.
- [ ] **Step 8:** Run the Verify command of 2.2, tick 2.2 and commit (`docs(openspec): record the trial of the skill for the daily report`).

## Task 3.1: Documents

- [ ] **Step 1:** `git apply openspec/changes/run-daily-report-by-skill/prototype/3-docs.patch`. When 2.2 changed the way of the trial, bring the documents to it. Run the Verify command of 3.1.
- [ ] **Step 2:** Tick 3.1 and commit (`docs: describe the skill for the daily report`).

## Task 3.2: Gate

- [ ] **Step 1:** Write `handoff.md` by `openspec/templates/handoff.md`, with the text for the pull request: what the last section of the task asks for, and the trial with agent, model, requests, calls, state of the ledger and what went wrong. For later tasks: `on-board-owner` can use these steps over its longer list, and a list of 200 rows may be too long for one answer of a client.
- [ ] **Step 2:** Commit, then run the Verify command of 3.2 on the clean checkout (shell timeout at least 320 s). Record the result, tick 3.2 and commit (`docs(openspec): record the gate result of the skill for the daily report`).
