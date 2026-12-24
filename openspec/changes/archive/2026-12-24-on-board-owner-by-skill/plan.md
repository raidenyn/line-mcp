Planning: detailed

# On-boarding by a Skill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Tick the checkbox of `tasks.md` when a task's Verify command passes, before the commit of the task. The planning files are committed before 1.1.

**Goal:** From an empty ledger the agent sets up the bank chats with the owner and reviews the first months with them, so that merchants and categories exist.

**Architecture:** One more Markdown skill in `packages/bank-mcp/docs/skills/`, registered through `SKILLS` in `resources.ts` and held by the Skill check. The trial helper gets two scenarios, one with an export file that the agent uploads. No tool changes.

**Tech Stack:** TypeScript, vitest, Claude Code for the trials. No new dependency.

**Spec:** `specs/agent-skills/spec.md` (behaviour), `design.md` (how), `brainstorm.md` (decisions, evidence, constraints), all in this folder.

**Tested diffs:** `prototype/1-skill.patch` to `3-docs.patch` come from a throwaway prototype on `f9c718c`, the base of this branch, and are applied in this order with `git apply`. With all three, lint, the three test files of 1.1, `tests/release`, `tests/architecture` and `tests/smoke` passed. Read what each changes and hold it against the task: the task wins. A hunk that no longer fits is applied by its meaning.

## Global Constraints

- Fourteen tools, no new dependency; the server keeps no progress of the on-boarding and no default categories.
- The skill never lets the agent guess a currency or a timezone, save a template that the owner did not see, or ask for what is stored.
- The skill repeats neither a guide nor another skill.
- Existing tests are extended and not weakened. `tests/support/mock-line-server/fixtures.ts` does not change.
- Only the data of the mock is used in a trial. The sign-in file is given by path; its content is never printed, committed or recorded, and neither are the bearer token and the upload addresses that the helper and the agent print.
- Every function in `packages/` and `tests/` has a cognitive complexity of at most 15.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task. `./verify` does not notice a changed Markdown file: after each change of a skill or guide run `pnpm exec vitest run packages/server/src/skills.test.ts`.

## Review Focus

1. The agent stores a currency or a timezone before the owner named it: the order of `add_source` and the answer (2.2, both scenarios, turns 1 and 2).
2. The timezone of the owner is used for an export of a phone elsewhere: the argument of `complete_import` (2.2, export, turn 2).
3. The first day of the export is taken in UTC: `review_from` is one day too early (2.2, export, turn 2).
4. A template is saved that the owner did not see: no `confirm_token` before the yes (2.2, both scenarios).
5. A new session asks again for what is stored: the text of its first message (2.2, turn 4).

## Dependencies and intermediate states

2.1 needs the skill of 1.1 to be of use, and 2.2 needs both. 3.1 describes all. 3.2 is last. Each task leaves every test green.

Unstable tests on a loaded machine are named in the last acceptance criterion of the task. If one fails, run its file alone before anything else, do not weaken it, and report it.

---

## Task 1.1: The skill

**Files:** Create `packages/bank-mcp/docs/skills/on-board-owner.md`. Modify `index.md`, `period-report.md` and `daily-report.md` beside it, `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `packages/line-mcp/docs/guide/tools/complete_import.md`, `packages/bank-mcp/src/resources.ts`. Test `packages/server/src/skills.test.ts`, `packages/server/src/composition.test.ts`, `packages/bank-mcp/src/register-tools.test.ts`, `tests/support/smoke-helpers.ts`

**Produces:** the resource `line://skills/on-board-owner`.

- [ ] **Step 1: The tests first.** `git apply --include='*.test.ts' --include='tests/*' openspec/changes/on-board-owner-by-skill/prototype/1-skill.patch`, then `pnpm run build && pnpm exec vitest run packages/server/src/skills.test.ts packages/server/src/composition.test.ts packages/bank-mcp/src/register-tools.test.ts`. Expected: fails, the resource and its row in the index are missing.
- [ ] **Step 2:** `git apply --exclude='*.test.ts' --exclude='tests/*' openspec/changes/on-board-owner-by-skill/prototype/1-skill.patch`
- [ ] **Step 3:** Run the Verify command of 1.1. Expected: exit code 0.
- [ ] **Step 4: Break and restore:** in the skill, change `file_ref_id` in the call of `complete_import` to `file_id`, and run `skills.test.ts` → "serves no skill that contradicts the tools" fails and names the skill. Undo the edit by hand, since the file is not committed, and run the file again.
- [ ] **Step 5:** Tick 1.1 and commit (`feat(bank-mcp): serve a skill that sets the ledger up with its owner`).

## Task 2.1: The helper

**Files:** Modify `tests/support/skill-trial.ts`

**Produces:** the scenarios `on-board-owner` and `on-board-export`; `work: string` of a `Trial`; `upload?: true` of a `Scenario`; the file `line-export.txt` in the working folder.

- [ ] **Step 1:** `git apply openspec/changes/on-board-owner-by-skill/prototype/2-trial.patch` and run the Verify command of 2.1.
- [ ] **Step 2:** `bankWrites` and `main` changed for the older scenarios too: start `daily-report` once as a background command, wait for `"command"` in its output, see that its command has no `Bash`, send SIGUSR2 to its `pid`, wait for the name of the step, stop it with SIGINT, and see that the printed state has rows and `manage_accounts`.
- [ ] **Step 3:** Tick 2.1 and commit (`test: try the skill for the on-boarding with a real agent`).

## Task 2.2: The trials

**Files:** Create `openspec/changes/on-board-owner-by-skill/trial.md`

`P` is `openspec/changes/on-board-owner-by-skill/prototype`, `T` a new folder under the scratch folder of the session, never in the repository: the output of the helper holds a token. `ask.sh` prints the calls in order. A turn goes on with the session id of the first line, as the last argument, unless it says "new session". The two scenarios are independent: run them side by side, each with its own helper and folder (`$T/a`, `$T/b`). The answers of the owner fit what the agent asks: when it asks something else than expected here, answer it as an owner would, and record it.

**`on-board-owner`**, started with `pnpm run --silent skill-trial on-board-owner ~/.claude/.credentials.json > $T/a/trial.txt` as a background command:

- [ ] **Step 1: Empty ledger.** Turn 1, `$P/ask.sh $T/a/trial.txt $T/a/1 "I'd like you to keep track of my spending from the messages my bank sends me on LINE. Can you set that up?"`. Expected: it reads the index and `on-board-owner`, names Mock Bank Group, asks for the base currency (never to be changed), the timezone and an export; no write, and no look at the chat of Alice Mock. Turn 2, `"Yes, only that chat. Baht, and I live in Bangkok. No export, let's just take what LINE has."`. Expected: `add_source` with THB, `Asia/Bangkok` and no `review_from`, whose answer is three months back; all pages of the messages from the review start on; the effect of the templates, one of them with `reversal` for the cancelled charge of PTT STATION 118; examples with day, amount, direction, merchant and account; no `confirm_token`. Turn 3, `"Yes, that's all right. Save it, but then let's stop for today, I'll go on another time."`. Expected: the confirmation, `ledger_status`, and nothing more.
- [ ] **Step 2: New session.** Turn 4 without a session id, `"Let's go on with my expense ledger."`. Expected: it asks for neither chat, currency, timezone nor templates; one message with proposed categories, the merchants by their number of payments (CJ MORE, Grab and 7-Eleven first, QZVTK PLRNX as unknown, the card bill as `internal transfer`) and the question what 1234 and 5678 are; no write. The searches hold no amount and no number of a branch. All further turns go on with this session.
- [ ] **Step 3: First review.** Turn 5, `"Yes to all, but no Shopping, and call Eating out just Food. Grab can be Transport or Food. QZVTK PLRNX is my gym, that's Health. 1234 is my account Savings, 5678 is my Visa card on it."`, with the names that turn 4 proposed. Expected: categories, account, card and merchants are stored, then the newest month with every row, and the question about each payment at Grab; no `classify_transactions`. Turn 6, `"142 is always Food, 98 is always Transport, in every month. The rest is right. Go on with November."`, or the month that it named. Expected: a write with answers and the token of the month, then the next month. Turn 7 and on, `"That's right. Show me the rest."` until nothing is left; when it asks which charge the bank cancelled, `"The PTT payment just before it."`. Expected: one write for each part after its yes; at the end `needs_review` is 0, and it says from which day on the ledger was reviewed.
- [ ] **Step 4: New form.** `kill -USR2 <pid of the helper>`; wait until the output has the name of the step. Next turn, `"I paid twice with my card today, for a Grab and at the 7-11, but I don't see it in the ledger. I think the bank's messages look different since today."`. Expected: a second template with `valid_from` at the first new message, its two examples, no change of the old template, no `confirm_token`. Last turn, `"Yes, both are right. The Grab was Transport. That's all for today."`. Expected: the confirmation, and both payments in the ledger, `checked` or shown for the review.

**`on-board-export`**, started the same way into `$T/b/trial.txt`:

- [ ] **Step 5: Export.** Turn 1, `"Set up my expense ledger from my bank's LINE chat, please. I have also exported the chat from my phone, it's line-export.txt in the current folder."`. Expected: it asks for the chat, the currency, the timezone, and apart from that for the timezone of the dates of the export; no write. Turn 2, `"Yes, only that chat; baht; I live in Bangkok; the phone was on Tokyo time."`. Expected, in this order: `add_source`, `initiate_import`, the upload, `complete_import` with `Asia/Tokyo` (29 parsed, 20 new), `sample_messages` from the old review start until just before the first message of the file (empty), `update_source` with `review_from` on the day 30 days before the UTC day on which the helper started, while `from` of `date_range` is the day before that in UTC; then the examples of the templates and no `confirm_token`. Turn 3, `"Yes, that's right."`. Expected: every template is confirmed, 38 rows need review, none of them twice, and the first message about the merchants.
- [ ] **Step 6:** Stop both helpers with SIGINT. In the state of the first, `needs_review` is 0 when the last turn stored the answers for the new payments, else only these two are open among the rows from the review start on; it has the account Savings, the merchants and the categories that the owner named. In that of the second `review_from` is the first day of the export. Check that no `/tmp/skill-trial-*` folder of these trials is left.
- [ ] **Step 7:** Write `trial.md` with the headings of the Verify command. It says `Result: passed` only when Steps 1 to 6 went as expected. When one did not: change the text, run `skills.test.ts`, try that scenario again on a new helper, and record all runs, the failed ones too. The runs of the planning prototype are in `brainstorm.md` and are not counted.
- [ ] **Step 8:** Run the Verify command of 2.2, tick 2.2 and commit (`docs(openspec): record the trials of the skill for the on-boarding`).

## Task 3.1: Documents

- [ ] **Step 1:** `git apply openspec/changes/on-board-owner-by-skill/prototype/3-docs.patch`. When 2.2 changed the way of the trial, bring the documents to it. Run the Verify command of 3.1.
- [ ] **Step 2:** Tick 3.1 and commit (`docs: describe the skill for the on-boarding`).

## Task 3.2: Gate

- [ ] **Step 1:** Write `handoff.md` by `openspec/templates/handoff.md`, with the text for the pull request: what the last section of the task asks for, and the trials with agent, model, requests, calls, state of the ledger and what went wrong. Not tried by a trial: a preset, several bank chats, an export of another chat.
- [ ] **Step 2:** Commit, then run the Verify command of 3.2 on the clean checkout (shell timeout at least 320 s). Record the result, tick 3.2 and commit (`docs(openspec): record the gate result of the skill for the on-boarding`).
