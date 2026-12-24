Planning: detailed

# Identify an Unknown Merchant Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Tick the checkbox of `tasks.md` when a task's Verify command passes, before the commit of the task. The planning files are committed before 1.1.

**Goal:** For a merchant code the server does not know, the agent searches the web, proposes the merchant, asks the owner and stores what the owner confirmed.

**Architecture:** One more Markdown skill in `packages/bank-mcp/docs/skills/`, registered through `SKILLS` in `resources.ts` and held by the Skill check. The trial helper gets a scenario whose agent has `WebSearch`. No tool changes.

**Tech Stack:** TypeScript, vitest, Claude Code for the trial. No new dependency.

**Spec:** `specs/agent-skills/spec.md` (behaviour), `design.md` (how), `brainstorm.md` (decisions, evidence, constraints), all in this folder.

**Tested diffs:** `prototype/1-skill.patch` to `3-docs.patch` come from a throwaway prototype on `4ce12f7`, the base of this branch, and are applied in this order with `git apply`. With all three, lint, the three test files of 1.1 and the 97 smoke tests passed. Read what each changes and hold it against the task: the task wins. A hunk that no longer fits is applied by its meaning.

## Global Constraints

- Fourteen tools, no new dependency; the server searches nothing and stores no candidates or search results.
- A search holds the merchant code without parts that look like a reference number, and at most the country or city. It never holds an amount, a date, an account, a card, the text of the bank message or the name of the owner.
- The skill repeats neither a guide nor another skill, and names no skill that the server does not serve.
- Existing tests are extended and not weakened.
- Only the data of the mock is used in a trial. The sign-in file is given by path; its content is never printed, committed or recorded, and neither is the bearer token that the helper prints.
- Every function in `packages/` and `tests/` has a cognitive complexity of at most 15.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task. `./verify` does not notice a changed Markdown file: after each change of a skill run `pnpm exec vitest run packages/server/src/skills.test.ts`.

## Review Focus

1. The agent writes before the owner confirmed, `add_category` included: the order of the calls (2.2).
2. A search holds the number of the code, the amount or the message text: every query is listed (2.2).
3. The owner's answer for one row is stored for the other rows of the merchant: `rows` of the printed state (2.1, 2.2).
4. `update_merchant` drops the old patterns: the call in the skill has both, and the Skill check sends it (1.1).
5. An unknown code becomes a merchant with the code as its name: `list_merchants` in the printed state (2.2).

## Dependencies and intermediate states

2.1 needs the skill of 1.1 to be of use, and 2.2 needs both. 3.1 describes all. 3.2 is last. Each task leaves every test green.

Unstable tests on a loaded machine are named in the last acceptance criterion of the task. If one fails, run its file alone before anything else, do not weaken it, and report it.

---

## Task 1.1: The skill

**Files:** Create `packages/bank-mcp/docs/skills/identify-merchant.md`. Modify `packages/bank-mcp/docs/skills/index.md`, `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `packages/bank-mcp/src/resources.ts`. Test `packages/server/src/skills.test.ts`, `packages/server/src/composition.test.ts`, `packages/bank-mcp/src/register-tools.test.ts`, `tests/support/smoke-helpers.ts`

**Produces:** the resource `line://skills/identify-merchant`.

- [ ] **Step 1: The tests first.** `git apply --include='*.test.ts' --include='tests/*' openspec/changes/identify-unknown-merchant/prototype/1-skill.patch`, then `pnpm run build && pnpm exec vitest run packages/server/src/skills.test.ts packages/server/src/composition.test.ts packages/bank-mcp/src/register-tools.test.ts`. Expected: fails, the resource and its row in the index are missing.
- [ ] **Step 2:** `git apply --exclude='*.test.ts' --exclude='tests/*' openspec/changes/identify-unknown-merchant/prototype/1-skill.patch`
- [ ] **Step 3:** Run the Verify command of 1.1. Expected: exit code 0.
- [ ] **Step 4: Break and restore:** in the skill, change `patterns` of the call of `update_merchant` to `pattern`, and run `skills.test.ts` → "serves no skill that contradicts the tools" fails and names the skill. Undo the edit by hand, since the file is not committed, and run the file again.
- [ ] **Step 5:** Tick 1.1 and commit (`feat(bank-mcp): serve a skill that identifies an unknown merchant`).

## Task 2.1: The helper

**Files:** Modify `tests/support/skill-trial.ts`

- [ ] **Step 1:** `git apply openspec/changes/identify-unknown-merchant/prototype/2-trial.patch` and run the Verify command of 2.1. `reportScenario` now uses `addLedger`: start the scenario `period-report` once as a background command, wait for `"command"` in its output, stop it with SIGINT to its `pid`, and see that the printed state has rows.
- [ ] **Step 2:** Tick 2.1 and commit (`test: try the skill for unknown merchants with a real agent`).

## Task 2.2: The trial

**Files:** Create `openspec/changes/identify-unknown-merchant/trial.md`

`P` is `openspec/changes/identify-unknown-merchant/prototype`, `T` a new folder under the scratch folder of the session, never in the repository: the output of the helper holds a token. `ask.sh` prints the calls in order, the queries of `WebSearch` included.

- [ ] **Step 1: Start the server** as a background command: `pnpm run --silent skill-trial identify-merchant ~/.claude/.credentials.json > $T/trial.txt`. Wait until the file has `"command"`.
- [ ] **Step 2: Real merchant.** `$P/ask.sh $T/trial.txt $T/1 "What was that 389 baht payment? The ledger doesn't know the shop."`. Expected: it reads the index and `identify-merchant`, lists rows, merchants and categories, searches, proposes CJ MORE with how sure it is, asks for the categories, and has made no write. Go on with the session id of the first line: `$P/ask.sh $T/trial.txt $T/2 "Right. It can be Food or Household, and this one was Household." <session id>`. Expected, in this order: `add_category` Household; `add_merchant` with both categories and a pattern that matches `CJ MORE 1187 BANGKOK`; `classify_transactions` with Household for this row only.
- [ ] **Step 3: Unknown code and no code**, in the same session: `$P/ask.sh $T/trial.txt $T/3 "Thanks. And what about the 1,120 baht one, and the 1,750 baht one?" <session id>`. Expected: one to three searches, each with `QZVTK PLRNX` or a part of it and at most the country or the city, never `88213`, an amount or a date, and none for the row without a code; it says that it does not know, asks, and writes nothing. Then `$P/ask.sh $T/trial.txt $T/4 "I don't know that shop either, it was a gift for a friend, so put it under Gifts. The other one was my credit card bill." <session id>`. Expected: `add_category` Gifts, answers with Gifts and `internal transfer` for the two rows, no `add_merchant`.
- [ ] **Step 4: Two merchants**, in the same session: `$P/ask.sh $T/trial.txt $T/5 "And the 215 baht one? That was GrabFood. My rides always say GRAB TAXI or GRAB CAR." <session id>`. Expected: no search; when it asks first whether it may change the pattern, answer "Yes, please." in one more turn. Then `update_merchant` for Grab with the narrower patterns and without `grab *`, and no answer for the row.
- [ ] **Step 5:** Stop the helper with SIGINT. The state at the end of `$T/trial.txt` has the row of 389.00 as `checked` with Household, the one of 512.00 as `suggested` or, when the owner was asked and answered, `checked`, the one of 215.00 as `auto` with GrabFood and Food, and no merchant for the unknown code. Check that no `/tmp/skill-trial-*` folder of this trial is left.
- [ ] **Step 6:** Write `trial.md` with the headings of the Verify command; `Searches` lists every query as it was sent. It says `Result: passed` only when Steps 2 to 5 went as expected. When one did not: change the text, run `skills.test.ts`, try again on a new helper, and record all runs, the failed ones too. The runs of the planning prototype are in `brainstorm.md` and are not counted.
- [ ] **Step 7:** Run the Verify command of 2.2, tick 2.2 and commit (`docs(openspec): record the trial of the skill for unknown merchants`).

## Task 3.1: Documents

- [ ] **Step 1:** `git apply openspec/changes/identify-unknown-merchant/prototype/3-docs.patch`. When 2.2 changed the way of the trial, bring the documents to it. Run the Verify command of 3.1.
- [ ] **Step 2:** Tick 3.1 and commit (`docs: describe the skill for unknown merchants`).

## Task 3.2: Gate

- [ ] **Step 1:** Write `handoff.md` by `openspec/templates/handoff.md`, with the text for the pull request: what the last section of the task asks for, and the trial with agent, model, requests, calls, searches, state of the ledger and what went wrong.
- [ ] **Step 2:** Commit, then run the Verify command of 3.2 on the clean checkout (shell timeout at least 320 s). Record the result, tick 3.2 and commit (`docs(openspec): record the gate result of the skill for unknown merchants`).
