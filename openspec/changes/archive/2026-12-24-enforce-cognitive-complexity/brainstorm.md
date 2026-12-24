## Design Summary

Issue #216: every function has a cognitive complexity limit of 15, measured by Biome's `noExcessiveCognitiveComplexity`. Code above it today is frozen per file at its highest score. Agents learn the limit before they write code (`AGENTS.md` and a hooked rule), can print scores (`pnpm run complexity [path]`), and the check runs at every turn end, after each ticked task, in `pnpm run lint` and so in CI. No production code changes.

One script, `scripts/complexity.mjs`, holds both the check and the score listing. The check also rejects the two ways past the limit that the probes found: suppression comments and nested Biome configs.

## Outcome

Outcome: ready
Authority: issue #216, the task file of this run. It records the owner's approval of the design, of Biome as a new dependency and of the limit of 15 for tests, dated 2026-12-24.
Assumptions, each probed 2026-12-24 on `a731f6c` with Biome 2.6.12 in scratch copies outside the repository:
- The current values still hold. Measured again: 44 functions in 24 files above 15. The highest scores per file equal the table of the issue; only line numbers under `tests/support/mock-line-server/` moved, and `server.ts:122` is now 26 (18 in the issue), below that file's 32.
- The limit is exact: a function that scores 15 passes, one that scores 16 fails, for `.js`, `.cjs`, `.mjs`, `.ts`, `.cts` and `.mts` (and `.jsx`, `.tsx`, added after review) in `packages/`, `scripts/` and `tests/`. Files in `dist`, `packages/line-client/assets/` and `.agents/harness/` are not checked.
- A listed file is held at its limit: `signer.ts` (18) with one more nested `if` fails with "Excessive complexity of 20 detected (max: 18)".
- One rule only is possible: `linter.rules.preset: "none"` with this rule, `formatter` and `assist` off. `recommended: false` works too but is deprecated in 2.6 and prints a notice.
- The run is fast: 0.28 to 0.35 s for the whole repository. In the gate's own report: 354 ms.
- The limit can be bypassed. Every form of `biome-ignore` comment (line, block, doc block, `-all`, `-start`) silences the rule, and a nested `biome.json`, `.biome.json`, `biome.jsonc` or `.biome.jsonc` with `"root": false` changes it for its folder, also with `--config-path`. Biome has no switch against either. A file above 1 MiB is skipped with a warning only; `--error-on-warnings` turns that into a failure, and the current code passes with it.
- Lower scores can be printed: a config with `maxAllowedComplexity: 1` (the smallest allowed value) and `--reporter=json` reports all 863 functions that score 2 or more, as path, position and score. The config may lie outside the repository when each folder pattern starts with `**/` and the folders are given as arguments; it then finds the same 863.
- The gate flags a raised limit. Probe in a clone with `biome.json` in `testFiles`: failed run, limit raised to 16, next run: "this pass does not count: what it is judged by changed after verification failed: biome.json", exit 1.
- The dependency installs with the pinned pnpm 12.18.0, adds no build script and no peer dependency, and is a dev dependency, so `pnpm prune --prod` removes it from the images.
Constraints:
- ESLint stays as it is; `.agents/harness/` and `packages/line-client/assets/ltsm/` are never edited; no production code changes (issue #216, `AGENTS.md`).
- `AGENTS.md` has at most 200 lines (`instruction-files.root.cap` in `.agents/harness.json`) and is at 200.
- `testFiles` replaces the tool's default list, so the defaults stay in it (issue #216, `.agents/harness/verify-gate/lib/guard.mjs`).
- Every gate command needs a counterpart in CI (`tests/release/verify-entrypoint.test.ts`), and `agent-policy.test.ts` fixes the turn-end commands.
- Rule pointers in `AGENTS.md` are generated: `node .agents/harness/rule-engine/cli.mjs pointers` (`openspec/specs/agent-rule-delivery`).
- A structural change updates `docs/ARCHITECTURE.md` in the same pull request; each task has a `Verify:` line; Conventional Commits; `./verify` after each step, `./verify task-end` before the pull request (`AGENTS.md`).

## Approach and alternatives

`scripts/complexity.mjs --check` is the gate command and the second half of `pnpm run lint`. It scans for suppressions and nested configs, then runs `biome lint`. Rejected:

- **`biome lint` directly as the command.** The simplest form, but one comment then bypasses the limit.
- **ESLint's `no-warning-comments` against suppressions.** The issue says ESLint stays as it is, and it does not see nested configs.
- **A release test against suppressions.** It runs only at `task-end`, so a bypass would pass every turn end.

## Key Decisions

- Owner, 2026-12-24, issue #216: "The owner approved this design, including Biome as a new dependency and the limit of 15 for tests, on 2026-12-24. Use it as the input of the OpenSpec change; do not ask again about what it settles."
- Biome is pinned to exactly 2.6.12, the latest release and the one the issue measured with.
- Any occurrence of the suppression keyword in a file under the three folders fails, not only one that names this rule: Biome runs no other rule here, so no use of it is legitimate. Any Biome config other than the root `biome.json` fails too.
- A release test compares each `overrides` limit with the highest score of its file, so a limit goes down together with the code. It is not part of the turn-end check: there it would fail in the middle of a refactoring, and lowering the limit after that failure would be flagged. The guidance says to lower the limit in the same step.
- `pnpm run complexity [path]` prints functions that score 2 or more; Biome cannot report 0 and 1. It always exits 0 unless Biome could not run or a path cannot be read: it informs, the check judges.

## Work decisions

Design: detailed — the script has two modes and a contract that the gate, `lint` and a test share; two implementers could split it differently.
Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning.
Execution: direct — five small tasks in sequence that share files; no split passes the delegation test.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — every mechanism is proven by a probe, and later tasks only wire or describe the script.
- Reversible: holds — no removed or renamed requirement and no migration; removing the script, the config and the dependency undoes it.
- No staged review required: holds — the one Ask row that could apply, a new dependency, is settled by the owner's approval in the issue, and the owner asked for no staged review.

Re-check: holds
Batched review: 1 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode `batch` (criteria).
- Re-check: holds
- Batched review: 1 rounds, clean. Five low findings, all fixed: the exact form of the listing's include patterns, a test of the shape of `biome.json`, several paths and unparsable files in the listing, and `build` in place of `feat` for the commits and the pull request title.
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for planning reviews (owner instruction: "Review rounds: 5")
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- New dependency `@biomejs/biome` 2.6.12 (dev, exact), approved in the issue.
- Suppression comments and nested Biome configs fail the check (the issue left the way open).
- Limits are held equal to the highest score by a release test, which the issue asks for as a criterion but not as a check.
- `pnpm run complexity` is added to the allow-list of `.claude/settings.json`, like the other safe commands.

- Apply, whole-branch review: clean in 2 rounds. Round 1: 0 critical, 1 high (a checkout inside the checkout broke `--check`), 6 low, all fixed. Round 2: 0 open.
- Executor: tasks were implemented from `plan.md` in the session under test-driven development; `superpowers:executing-plans` was not invoked.

## Questions to the owner

None.

## Open Questions

None.
