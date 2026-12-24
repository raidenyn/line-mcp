# Handoff — on-board-owner-by-skill

## Change

- Change id: `on-board-owner-by-skill`
- Change folder: `openspec/changes/on-board-owner-by-skill/`

## State

- Current task: none; the apply reviews, verify and finalize remain
- Head commit: `2c7e9ab` plus this file, on `feat/235-on-board-an-owner-by-a-skill`
- Tasks: `5` of `5` complete

## Verified

- `pnpm exec vitest run` of `skills.test.ts`, `composition.test.ts`, `register-tools.test.ts` — 59 passed
- `pnpm run test:smoke` — 97 passed
- `pnpm exec vitest run tests/release` — 271 passed; `openspec validate --all --strict` — 14 passed
- The two Skill trials — `trial.md`, `Result: passed`
- `./verify task-end` on `61b7137` — passed

## Remaining

- The apply reviews, verify and finalize

## Risks

- The first run of `on-board-owner` split a confirmed merchant; the text now forbids it and the
  second run kept it (`trial.md`).

- The scenario `on-board-export` lets the agent run `curl`, and its folder holds the export.

## Text for the pull request

`feat(bank-mcp): on-board an owner by a skill`

Closes raidenyn/line-mcp#235

**Acceptance criteria**

1. The index names all four skills and the Skill check passes, messenger calls included:
   `skills.test.ts` and `composition.test.ts`.
2. On-boarding from an empty ledger: Skill trial `on-board-owner`, `trial.md`, turns 1 to 8. Currency and
   timezone asked before `add_source`, no `confirm_token` before the yes, and `needs_review` 0 at the
   end.
3. Export of one month: Skill trial `on-board-export`. The timezone of the export was asked and used,
   `review_from` became its first day (2026-11-24); without an export it is three months back.
4. A new session after the templates asked for nothing stored: `trial.md`, turn 4.
5. `./verify task-end` passed on `61b7137` (changed, complexity, lint, openspec, instructions, rules, tests).

**Changed:** the skill `on-board-owner` with its registration; `index.md`, `period-report.md`,
`daily-report.md` and both overviews; the description of the answer in the guide of `complete_import`;
the Skill trial helper (two scenarios, one with an export and `curl`); tests; `docs/ARCHITECTURE.md`,
`README.md`. No tool changed, no new dependency, no contract changed.

**Differs from the task:** the guide of `complete_import` also changed, which the task does not list.
**Trials:** Claude Code 2.1.355 with claude-opus-5-6; requests, calls, state of the ledger and what went
wrong are in `trial.md`. A first run of `on-board-owner` failed (the agent split a confirmed merchant without asking); the skill was changed and the run repeated. Not tried: a preset, several bank chats, an export of another chat.
**Effects on later tasks:** none known. **Proposed new task:** none.
