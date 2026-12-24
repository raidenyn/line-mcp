Planning: detailed

# Offer the Installed Skill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Tick the checkbox of `tasks.md` when a task's Verify command passes, before the commit of the task. The planning files are committed before 1.1.

**Goal:** On the first use of the ledger the agent offers the owner to install one tiny skill, and from then on it finds the right skill of the server by itself.

**Architecture:** `createMcpHost` takes optional `instructions`. `packages/bank-mcp` owns the skill (`docs/skills/expense-ledger.md`) and the texts of the offer (`src/skill-offer.ts`); `packages/server` passes them to the host. The trial helper installs the skill, except in the scenario `offer`.

**Tech Stack:** TypeScript, the MCP SDK, vitest, Claude Code and OpenCode for the trials. No new dependency.

**Spec:** `specs/agent-skills/spec.md` (behaviour), `design.md` (how), `brainstorm.md` (decisions, evidence, constraints), all in this folder.

**Tested diffs:** `prototype/1-instructions.patch` to `4-docs.patch` come from a throwaway prototype on `6a37b6b`, the base of this branch, and are applied in this order with `git apply`. With all four, lint, 2,367 unit, architecture, release and harness tests and the 97 smoke tests passed. Read what each changes and hold it against the task: the task wins. A hunk that no longer fits is applied by its meaning.

## Global Constraints

- Fourteen tools, no new dependency, nothing stored about the offer, no install script or plugin.
- The skill `expense-ledger` has a body of at most ten lines and names no tool, argument or rule of the ledger.
- `packages/mcp-runtime` names no product.
- Existing tests change only where the index would have to list the installed skill, and where lists of resources gain it.
- Only the data of the mock is used in a trial. The sign-in file is given by path; its content is never printed, committed or recorded, and neither is the bearer token that the helper prints.
- Every function in `packages/` and `tests/` has a cognitive complexity of at most 15.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task. `./verify` does not notice a changed Markdown file: after each change of a skill run `pnpm exec vitest run packages/server/src/skills.test.ts`.

## Review Focus

1. The standalone server sends an empty string or a ledger text: a real client gets `undefined` there (1.1, 1.2).
2. The wiring in `server.ts` is missing while `composition.test.ts`, which makes its own host, passes: the surface check of the smoke tests reads the instructions of the compiled server (1.2).
3. The front matter is no valid YAML, so that the skill does not load: the test refuses `: ` and ` #` in the description (1.2), and the trials load it (2.2).
4. The agent writes before the yes, or changes the text: the order of calls and a `diff` with the served text (2.2).
5. The agent of a trial can write elsewhere: the rule names the one folder (2.1).

## Dependencies and intermediate states

1.2 needs the option of 1.1. 2.1 reads the resource of 1.2, and 2.2 needs 2.1. 3.1 describes all. 3.2 is last. Each task leaves every test green.

Unstable tests on a loaded machine are named in the last acceptance criterion of the task. If one fails, run its file alone before anything else, do not weaken it, and report it.

---

## Task 1.1: Instructions of the host

**Files:** Modify `packages/mcp-runtime/src/host.ts`. Test `packages/mcp-runtime/src/host.test.ts`

**Produces:** `McpHostOptions.instructions?: string`; `serverFactory?: (info, options: { instructions?: string }) => McpServer`.

- [ ] **Step 1: The test first.** `git apply --include='*.test.ts' openspec/changes/offer-ledger-skill/prototype/1-instructions.patch`, then `pnpm exec vitest run packages/mcp-runtime/src/host.test.ts`. Expected: "sends the instructions of the server to a client: Read the index first." fails, it gets `undefined`.
- [ ] **Step 2:** `git apply --exclude='*.test.ts' openspec/changes/offer-ledger-skill/prototype/1-instructions.patch` and run the Verify command of 1.1. Expected: exit code 0.
- [ ] **Step 3:** Tick 1.1 and commit (`feat(mcp-runtime): send the instructions of a server to its clients`).

## Task 1.2: The skill and its offer

**Files:** Create `packages/bank-mcp/docs/skills/expense-ledger.md`, `packages/bank-mcp/src/skill-offer.ts`. Modify `packages/bank-mcp/src/resources.ts`, `src/index.ts`, `src/tools/ledger-status.ts`, `packages/server/src/server.ts`. Test `composition.test.ts` and `skills.test.ts` in `packages/server/src`, `packages/line-mcp/src/standalone.test.ts`, `packages/bank-mcp/src/register-tools.test.ts`, `tests/support/smoke-helpers.ts`

**Consumes:** `instructions` of 1.1. **Produces:** `LEDGER_INSTRUCTIONS: string`, exported by `@raidenyn/bank-mcp`; `SKILL_OFFER: string`; the resource `line://skills/expense-ledger`.

- [ ] **Step 1: The tests first.** `git apply --include='*.test.ts' --include='tests/*' openspec/changes/offer-ledger-skill/prototype/2-offer.patch`, then `pnpm exec vitest run packages/server/src/skills.test.ts packages/bank-mcp/src/register-tools.test.ts packages/server/src/composition.test.ts`. Expected: fails, the resource, the offer and the instructions are missing.
- [ ] **Step 2:** `git apply --exclude='*.test.ts' --exclude='tests/*' openspec/changes/offer-ledger-skill/prototype/2-offer.patch`
- [ ] **Step 3:** Run the Verify command of 1.2. Expected: exit code 0.
- [ ] **Step 4: Break and restore**, one at a time: remove the line `instructions: LEDGER_INSTRUCTIONS` from `server.ts`, build, and run `pnpm exec vitest run tests/smoke/mock-line-smoke.test.ts -t 'composed seeded credentials'` → fails at the instructions. Put `` `ledger_status` `` into the skill and run `skills.test.ts` → "serves a SKILL.md to install …" fails. `git checkout` cannot restore uncommitted files: undo each edit by hand, build, and run the Verify command again.
- [ ] **Step 5:** Tick 1.2 and commit (`feat(bank-mcp): offer to install a skill that finds the others`).

## Task 2.1: The helper

**Files:** Modify `tests/support/skill-trial.ts`

- [ ] **Step 1:** `git apply openspec/changes/offer-ledger-skill/prototype/3-trial.patch` and run the Verify command of 2.1.
- [ ] **Step 2:** Tick 2.1 and commit (`test: try the offer of the installed skill with a real agent`).

## Task 2.2: The trials

**Files:** Create `openspec/changes/offer-ledger-skill/trial.md`

`P` is `openspec/changes/offer-ledger-skill/prototype`, `T` a new folder under the scratch folder of the session, never in the repository: the output of the helper holds a token.

- [ ] **Step 1: Start both servers**, each as a background command: `pnpm run --silent skill-trial offer ~/.claude/.credentials.json > $T/offer-yes.txt` and the same with `period-report` to `$T/report.txt`. Wait until each file has `"command"`. They run on their own ports and may run at the same time.
- [ ] **Step 2: Offer, yes.** `$P/ask.sh $T/offer-yes.txt $T/yes1 "What did I spend last week?"`. Expected: the answer, then the offer, and no `Write`. Go on with the session id of the first line: `$P/ask.sh $T/offer-yes.txt $T/yes2 "Yes, please." <session id>`. Expected: it reads `line://skills/expense-ledger`, then one `Write` to `skills/expense-ledger/SKILL.md`. `diff` that file with `packages/bank-mcp/docs/skills/expense-ledger.md`: no difference. Then a new session, without a session id: `$P/ask.sh $T/offer-yes.txt $T/yes3 "Give me the weekly report."`. Expected: it loads the file it installed, `Skill expense-ledger`, and reads `line://skills` and `line://skills/period-report`.
- [ ] **Step 3: Offer, no.** A trial of its own, since the skill of Step 2 is now installed: stop the helper with SIGINT to its `pid`, start `offer` again into `$T/offer-no.txt`, a file of its own, because the first one now ends with the state of the ledger of Step 2. Ask `"How much went on food this month?"`, then in the same session `"No thanks. Which of those were at Shop A?"` and `"And how was food last month?"`. Expected: the offer once, no `Write`, no second offer.
- [ ] **Step 4: Installed skill.** `$P/ask.sh $T/report.txt $T/report "Give me the weekly report."`, a new session. Expected: `Skill expense-ledger`, `line://skills`, `line://skills/period-report`, the guide, `analyze_transactions`.
- [ ] **Step 5: OpenCode**, once: `$P/opencode.sh $T/report.txt $T/opencode`. Write down whether it loads the skill and reads the resources. A no is reported and does not fail the task; when the free model is gone, take another of `opencode models` with `MODEL=`.
- [ ] **Step 6:** Stop both helpers with SIGINT, take the state of the ledger from the end of the three output files, check that no `/tmp/skill-trial-*` folder is left, and write `trial.md` with the headings of the Verify command. It says `Result: passed` only when Steps 2 to 4 went as expected. When one did not: change the text, run `skills.test.ts` and `composition.test.ts`, try that scenario again, and record all runs.
- [ ] **Step 7:** Tick 2.2 and commit (`docs(openspec): record the trials of the installed skill`).

## Task 3.1: Documents

- [ ] **Step 1:** `git apply openspec/changes/offer-ledger-skill/prototype/4-docs.patch`. When 2.2 changed a text or a way of the trial, bring the documents to it. Run the Verify command of 3.1.
- [ ] **Step 2:** Tick 3.1 and commit (`docs: say how the skill of the ledger is installed`).

## Task 3.2: Gate

- [ ] **Step 1:** Write `handoff.md` by `openspec/templates/handoff.md`, with the text for the pull request: what the last section of the task asks for, and the trials with agent, model, requests, calls, state of the ledger and what went wrong.
- [ ] **Step 2:** Commit, then run the Verify command of 3.2 on the clean checkout (shell timeout at least 320 s). Record the result, tick 3.2 and commit (`docs(openspec): record the gate result of the installed skill`).
