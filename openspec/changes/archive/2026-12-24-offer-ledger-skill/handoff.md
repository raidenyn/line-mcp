# Handoff — offer-ledger-skill

## Change

- Change id: `offer-ledger-skill`
- Change folder: `openspec/changes/offer-ledger-skill/`

## State

- Current task: `none — all tasks complete`
- Branch: `feat/232-offer-to-install-the-small-skill-that-fi`
- Tasks: `6` of `6` complete

## Verified

- `pnpm run test:smoke` — 97 passed (task 1.2)
- `pnpm exec vitest run tests/release` — 271 passed; `pnpm exec openspec validate --all --strict` — passed (task 3.1)
- Skill trials on Claude Code and OpenCode — `trial.md`
- `./verify task-end` — passed on the clean checkout at `acaf37a`

## Remaining

- Whole-branch review, receipt, verify, finalize

## Risks

- On OpenCode with a free model the installed skill was listed but not used in two runs (`trial.md`)

## Text for the pull request

`Closes raidenyn/line-mcp#232`

On the first use of the ledger the agent answers and then offers the owner to install one tiny skill, `expense-ledger`, which leads it to
the skills of the server in later sessions. The composed server sends instructions when a client connects, `ledger_status` names the offer,
and the skill is served as `line://skills/expense-ledger`. No new tool or dependency; the server stores nothing about the offer.

**Acceptance criteria**

1. Instructions and the offer in `ledger_status`, none on the standalone server: met. `composition.test.ts`, `standalone.test.ts`,
   `host.test.ts` and the smoke test.
2. A valid `SKILL.md`, at most ten lines of body, no tool name: met. `packages/server/src/skills.test.ts`.
3. Offer, write only after a yes, no second offer after a no: met, two Skill trials on Claude Code.
4. With the skill, the weekly report follows `period-report`: met on Claude Code. OpenCode lists the skill and reads the resources; its
   free model did not load it in two report runs here (it did in the planning prototype), and once offered the install anyway.
5. `./verify task-end`: met, passed at `acaf37a`.

**Skill trials** (`trial.md` in the change folder): Claude Code 2.1.355 with `claude-opus-5-6`, OpenCode 2.6.6 with
`opencode/deepseek-v4.1-flash-free`; requests, tool calls, state of the ledger (unchanged) and what went wrong are there.

**Changed**

- Contract produced: Installed skill. Consumed unchanged: Skill resources, Skill check, Skill trial, Tool envelope.
- Areas: `mcp-runtime` (optional `instructions` of the host), `bank-mcp` (skill, offer texts, `ledger_status` description), `server`
  (passes them on), the Skill check and the other tests, the trial helper (scenario `offer`, installed skill elsewhere), `README.md`,
  `docs/ARCHITECTURE.md`.
- Spec: `agent-skills` gains the installed skill and the offer; the index leaves the installed skill out.

**Differs from the task**: nothing in scope, criteria or contracts. The README address of the skill text exists once this is merged.

**Size**: 194 insertions and 25 deletions in 16 files, outside `openspec/` (estimate: about 350 lines, 14 files).

**For later tasks**: a later skill joins `SKILLS` and the index as before; only `expense-ledger` stays out of the index. In a trial the skill
is installed unless the scenario is about the offer. `claude -p` cannot write into a folder named `.claude`.

**Proposed new task**: none.
