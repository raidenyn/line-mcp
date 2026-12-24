# Handoff — offer-ledger-skill

## Change

- Change id: `offer-ledger-skill`
- Change folder: `openspec/changes/offer-ledger-skill/`

## State

- Current task: `1.1`; the plan is complete and reviewed, nothing is implemented
- Branch: `feat/232-offer-to-install-the-small-skill-that-fi`
- Tasks: `0` of `6` complete

## Verified

- On a throwaway prototype of `6a37b6b` with all four patches: lint, 2,367 unit, architecture, release and harness tests, 97 smoke tests — passed
- Trials on that prototype, on Claude Code and OpenCode — as expected; the evidence is in `brainstorm.md`. They do not replace task 2.2
- `pnpm exec openspec validate --all --strict` — passed

## Remaining

- All tasks, in the order of `plan.md`

## Risks

- `claude -p` refuses to write into a folder named `.claude`; the helper uses another name
