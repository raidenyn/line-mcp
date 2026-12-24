# Handoff — enforce-cognitive-complexity

## Change

- Change id: `enforce-cognitive-complexity`
- Change folder: `openspec/changes/enforce-cognitive-complexity/`

## State

- Current task: `none — all tasks done, next: whole-branch review, verify, finalize`
- Head commit: `8159024` on `feat/216-enforce-a-cognitive-complexity-limit-of`
- Tasks: `5` of `5` complete

## Verified

Proof in a scratch clone of the branch (frozen install, build):

- `./verify` — exit 0; `complexity: passed` in 1.2 s with the other command running at the same time, 0.4 to 0.5 s on later runs
- A function that scores 16 in an untracked `scripts/probe.mjs` — `./verify` exit 1 (`scripts/probe.mjs:1:17 ... complexity of 16 detected (max: 15)`), `pnpm run lint` exit 1
- Then an `overrides` entry of 16 for that file — `./verify` exit 1: "this pass does not count: what it is judged by changed after verification failed: biome.json"
- Raising the general limit to 16 instead also fails: `tests/release/complexity.test.ts` pins it (`changed: failed`)
- One nested `if` in the listed `packages/line-client/src/signer.ts:73` — `--check` exit 1, "complexity of 20 detected (max: 18)"
- Rule delivery: a `Skill` PostToolUse event for `openspec-apply-change` and `openspec-ff-change` fed to the hook runtime printed the rule's first sentence

## Remaining

- Whole-branch review, apply receipt, verify, finalize

## Risks

- A limit added or raised before any failure is not flagged by the gate; the release test accepts only the real score, and the diff of `biome.json` shows it
