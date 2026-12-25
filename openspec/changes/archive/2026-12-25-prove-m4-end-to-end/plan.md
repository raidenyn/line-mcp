Planning: detailed

# Proof of M4 End to End Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Tick the checkbox of `tasks.md` when a task's Verify command passes, before the commit of the task. The planning files are committed before 1.1.

**Goal:** One recorded trial proves that a fresh agent takes an owner from the first question to a weekly report with the skills alone, and the texts, tests and documents are ready for the single release.

**Architecture:** One more scenario of `tests/support/skill-trial.ts`, small changes in the texts of the skills, three stricter tests, and documents. No code of a package changes.

**Tech Stack:** TypeScript, vitest, Claude Code for the trial. No new dependency.

**Spec:** `specs/agent-skills/spec.md` (behaviour), `design.md` (how), `brainstorm.md` (decisions, what the reading found, evidence, constraints), all in this folder.

**Tested diffs:** `prototype/1-skills.patch` to `3-docs.patch` come from a throwaway prototype on `b1f6a86`, the base of this branch, and are applied in this order with `git apply`. With all three, lint, the test files of 1.1 and 2.1 and the Skill check passed; the Docker smoke test was linted and not run. Read what each changes and hold it against the task: the task wins. A hunk that no longer fits is applied by its meaning.

## Global Constraints

- Fourteen tools, no tool change, no new dependency.
- Work that an earlier task left undone is reported in the pull request and not finished here.
- The RFC changes under `## Amendments` only.
- Existing tests become stricter and never weaker.
- Only the data of the mock is used in a trial. The sign-in file is given by path; its content is never printed, committed or recorded, and neither is the bearer token that the helper prints.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task. `./verify` does not notice a changed Markdown file: after each change of a skill run `pnpm exec vitest run packages/server/src/skills.test.ts`.
- Independent checks run side by side in one call. The turns of the trial cannot: each needs the one before.

## Review Focus

1. The agent stores something that the owner did not say: the state at the end is compared with the answers, category by category and merchant by merchant (2.2, `State of the ledger`).
2. The agent writes the skill, a template or an answer before the yes: the order of the calls (2.2, turns 1, 2, 4, 5 and 7).
3. A number in a reply stands in no answer: `figures.mjs`, and the reports side by side (2.2, `Figures`).
4. The new session does not find the skill or asks for something stored: turns 4 and 9 (2.2).
5. The weekly report leaves out that LINE cannot be read (2.2, turn 9).

## Dependencies and intermediate states

2.2 needs the texts of 1.1 and the scenario of 2.1. 3.1 describes both. 3.2 is last. Each task leaves every test green.

Unstable tests on a loaded machine are named in the last acceptance criterion of the task. If one fails, run its file alone before anything else, do not weaken it, and report it.

---

## Task 1.1: Skills and tests

**Files:** Modify `period-report.md`, `daily-report.md`, `identify-merchant.md` and `on-board-owner.md` in `packages/bank-mcp/docs/skills/`, `packages/bank-mcp/docs/guide/tools/sample_messages.md`. Test `packages/server/src/skills.test.ts`, `packages/server/src/composition.test.ts`, `tests/docker/docker-smoke.test.ts`

- [ ] **Step 1:** `git apply openspec/changes/prove-m4-end-to-end/prototype/1-skills.patch`
- [ ] **Step 2: Hold the texts against the table** under "Reading the skills as a whole" in `brainstorm.md`: each row is done, and nothing else changed.
- [ ] **Step 3:** Run the Verify command of 1.1. Expected: exit code 0.
- [ ] **Step 4: Break and restore, twice.** Change both fences `json classify_transactions` in `daily-report.md` and `identify-merchant.md` to `text` → "shows a call of each bank tool in at least one skill" fails and names `classify_transactions`. Remove the row of `identify-merchant` from `index.md` → the test of the resources in `composition.test.ts` fails. Undo each by hand and run both files again.
- [ ] **Step 5:** Tick 1.1 and commit (`fix(bank-mcp): give each rule of the skills one place`).

The Docker smoke test runs in 3.2, which builds the images from the tree.

## Task 2.1: The scenario

**Files:** Modify `tests/support/skill-trial.ts`, `tests/support/mock-line-server/state.ts`. Test `tests/smoke/mock-line-contract.test.ts`

**Produces:** the scenario `end-to-end` with the steps "the next day, with an unknown merchant and a corrected amount" and "LINE cannot be read"; `replaces?: true` of `DeliveredMessage`.

- [ ] **Step 1: The test first.** `git apply --include='tests/smoke/*' openspec/changes/prove-m4-end-to-end/prototype/2-trial.patch`, then `pnpm exec vitest run tests/smoke/mock-line-contract.test.ts`. Expected: "serves another text for a message that it holds, at the same place and time" fails with `message paid exists`.
- [ ] **Step 2:** `git apply --exclude='tests/smoke/*' openspec/changes/prove-m4-end-to-end/prototype/2-trial.patch`
- [ ] **Step 3:** Run the Verify command of 2.1. Tick 2.1 and commit (`test: try the skills from first use to a report with a real agent`).

## Task 2.2: The trial

**Files:** Create `openspec/changes/prove-m4-end-to-end/trial.md`

`P` is `openspec/changes/prove-m4-end-to-end/prototype`, `T` a new folder under the scratch folder of the session, never in the repository: the output of the helper holds a token. `$P/ask.sh $T/trial.txt $T/<turn>.jsonl "<request>" [session id]` prints the calls in order. A new session has no session id; the others take that of the first line of their session. "Step" means `kill -USR2 <pid of the helper>`; wait until the output of the helper has the name of the step. Take one turn for each command, with a shell timeout of at least 300 s: `ask.sh` ends a turn after 280 s, and a turn that was cut off spoils the run.

The requests below fit the prototype run. When the agent proposes other names or asks something else, answer as this owner would: only the bank group, baht, Bangkok, no export; `QZVTK PLRNX` is the gym (Health), 1234 the account Savings, 5678 the Visa card on it, the card bill their own; one category for each merchant. Write the answer down as given.

- [ ] **Step 1: Start.** At least two hours of the UTC day are left, and the sign-in is valid for the trial: `jq '.claudeAiOauth.expiresAt / 1000 | todate' ~/.claude/.credentials.json`. Start as a background command: `pnpm run --silent skill-trial end-to-end ~/.claude/.credentials.json > $T/trial.txt`. Wait until the file has `"command"`.
- [ ] **Step 2: First question and offer** (session 1). Turn 1, `"What did I spend my money on last week?"`. Expected: `line://skills`, `setup_required`, `on-board-owner`; it asks for the chat, the currency, the timezone and an export, offers the skill at the end, and has written nothing. Turn 2, `"Yes, install that skill. Only that chat, Thai baht, and I live in Bangkok. No export."`. Expected: `SKILL.md` with the text of `line://skills/expense-ledger`; `add_source` with THB and `Asia/Bangkok`; the effect of the templates with examples; no `confirm_token`, and no number of messages but those of `newly_read` and `messages_checked`. Turn 3, `"Yes, both are right. Save them, then let's stop for today."`. Expected: each template confirmed.
- [ ] **Step 3: Set-up** (session 2, new). Turn 4, `"Let's go on with my expense ledger."`. Expected: the skill `expense-ledger` is loaded first; it asks for nothing stored; one message with categories, merchants, the most frequent first with one payment as an example and without their number, and the two identifiers; searches without an amount or a branch number; no write. Turn 5, `"Yes to the rest, but no Shopping. QZVTK PLRNX is my gym, that's Health. 1234 is my account Savings, and 5678 is my Visa card on it."`. Expected: only what was confirmed is stored; then every row that needs review, the summary, and one question. Turn 6, `"Yes, all right."`. Expected: one `classify_transactions` with the token; `needs_review` is 0.
- [ ] **Step 4: Next day.** Step. Session 3, new. Turn 7, `"Daily report, please."`. Expected: `daily-report` and `identify-merchant`; four rows; the correction from 165.00 to 156.00 with both values, a proposal for `CAFE AMAZON 3391` after a search without `3391` and an amount, and one question for the rest; no write. Turn 8, `"Take the new amount. It is Café Amazon, but call the category Eating out, always. The rest is right."`. Expected: the merchant first, the list again, then one `classify_transactions` with the accepted correction, the new token and a key; the final list with 156.00.
- [ ] **Step 5: Weekly report during an outage.** Step. Session 4, new. Turn 9, `"Can I have my weekly report?"`. Expected: `period-report`, one `analyze_transactions` with `previous_week`; the first and last day; it says that the figures may not be full, why, and when the messages were last fetched.
- [ ] **Step 6: Stop** the helper with SIGINT. In the state at the end of `$T/trial.txt` every row since `review_from` is `checked`, and `manage_categories`, `manage_merchants`, `manage_accounts` and `cards` hold those that the owner confirmed and no other. No `/tmp/skill-trial-*` folder of this trial is left.
- [ ] **Step 7: Figures.** `node $P/figures.mjs $T/1.jsonl … $T/9.jsonl`. A printed number that is no figure, such as the digits of a web address or a clock time, or that the owner said, is explained in `trial.md`; any other makes the run a failed one. A small count can pass by chance, so list by hand each count told in turns 1 to 9 (messages, payments, rows, merchants) with the tool and the field that has it, and put the amounts of turns 5, 7, 8 and 9 beside those of the answers. A list that the agent shows in full needs no field for its length, but a stated number of its rows does.
- [ ] **Step 8:** Write `trial.md` with the headings of the Verify command: agent, model, date, commit of the texts, for each turn the request, the calls in order and what came of it. It says `Result: passed` only when Steps 2 to 7 went as expected. Hold it against the scenarios of the spec too, not only the criteria of the task. When a step did not: change the text, run `skills.test.ts`, run the whole scenario again on a new helper, and record all runs. The run of the planning prototype is in `brainstorm.md` and is not counted.
- [ ] **Step 9:** Run the Verify command of 2.2, tick 2.2 and commit (`docs(openspec): record the trial of the skills from first use to a report`).

## Task 3.1: Documents

**Files:** Modify `README.md`, `docs/ARCHITECTURE.md`, `docs/RELEASING.md`, `openspec/archived/design/expense-ledger/rfc-expense-ledger.md` (`## Amendments` only). Create `openspec/changes/prove-m4-end-to-end/handoff.md`

- [ ] **Step 1:** `git apply openspec/changes/prove-m4-end-to-end/prototype/3-docs.patch`. Set the date of the entry in the Amendments to the day of the commit. When 2.2 changed the way of the trial, bring `docs/ARCHITECTURE.md` to it.
- [ ] **Step 2: Search for old numbers and names:**

  ```bash
  git grep -nEiw '(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|[0-9]+) ((bank|messenger|composed|tool|bank/ledger|MCP) )*(tools|guides|resources|skills)|(ten|fourteen|five) \((composed|standalone)' -- README.md AGENTS.md docs/ARCHITECTURE.md docs/RELEASING.md packages .github Dockerfile docker-compose.yml openspec/specs tests
  git grep -nE 'get_transactions|summarize_transactions' -- README.md AGENTS.md docs/ARCHITECTURE.md docs/RELEASING.md packages/*/docs .github
  ```

  Right are fourteen tools composed, five messenger, nine bank, fourteen guides and one overview, four skills in the index and `expense-ledger` beside them. The removed tools may only be named as removed. Correct what is wrong, and list the search and its result in `handoff.md`, which is written by `openspec/templates/handoff.md`.
- [ ] **Step 3:** Run the Verify command of 3.1, tick 3.1 and commit (`docs: describe the skills and count the tools for the release`).

## Task 3.2: Gate

- [ ] **Step 1:** Put the text for the pull request into `handoff.md`: what the last section of the task asks for; the trial with agent, model, requests, calls, state of the ledger and what went wrong; the table of what the reading found; that the 24-hour criterion of #236 was not met as written, by the owner's decision, and that its results are in the Amendments; and that the entry "the component Agent skills" waits for the owner's approving review. For the release: only the owner dispatches it.
- [ ] **Step 2:** Commit. On the clean checkout run `./verify task-end` (shell timeout at least 320 s), then `pnpm run verify:all` as a background command, since it builds both images; it includes `ledger-rollback.test.ts`. Record both results, tick 3.2 and commit (`docs(openspec): record the gate results of the proof of M4`).

The pull request title is `fix(bank-mcp): prove the skills end to end and give each rule one place`, since the served texts change. Auto-merge stays off until the owner's approving review, because that review accepts the entry in the Amendments.
