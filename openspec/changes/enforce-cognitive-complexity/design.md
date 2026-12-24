## Context

The decisions, the evidence and the constraints are in `brainstorm.md`. This file adds the contract of the script and of the configuration, which the gate, `pnpm run lint`, `pnpm run complexity` and a release test share.

## Goals / Non-Goals

**Goals:** the limit of 15 with frozen files; the check at every turn end, in `lint` and in CI; no quiet way around it; scores on request.

**Non-Goals:** refactoring a listed function; a limit per function in a listed file (accepted weak spot of the issue); other Biome rules, its formatter or import sorting; a comparison of the limits with `main`.

## Decisions

**1. `biome.json`** at the root, and the only Biome config:

- `files.includes`: `packages/**/*.{js,cjs,mjs,jsx,ts,cts,mts,tsx}` and the same for `scripts` and `tests`, then `!!**/dist`, `!!packages/line-client/assets`, `!!**/.claude/worktrees` and `!!**/.worktrees` (a checkout inside the checkout has its own `biome.json`, which Biome would reject as a second root). Without the extensions Biome would also read JSON and Markdown. `.agents/harness/` is outside these folders.
- `linter.rules`: `preset: "none"` and the rule at level `error` with `maxAllowedComplexity: 15`. `formatter` and `assist` are off.
- `overrides`: one entry per listed file, `includes` holding exactly that path, sorted by path, with `maxAllowedComplexity` equal to the file's highest score.

**2. `scripts/complexity.mjs`** runs in the current directory, which is the repository root for every caller, and finds Biome with `createRequire(import.meta.url)`, so that a test can run it in a temporary repository. It starts Biome with `process.execPath`, not through `pnpm exec`, which would add its own start time to every turn end.

- `--check`: (a) `git grep --untracked` for the suppression keyword in `packages`, `scripts` and `tests`; (b) `git ls-files --cached --others --exclude-standard` for any `biome.json`, `biome.jsonc` or their dot forms other than the root `biome.json`; (c) `biome lint --config-path=biome.json --error-on-warnings --max-diagnostics=none`. All three run, every problem is printed, and the exit code is 1 when one of them failed. A failure ends with one line on what to do: split the function, do not raise the limit. A `git` that fails is a failure too, not an empty result.
- without `--check`: takes any number of paths, default the three folders, and prints one line per function that scores 2 or more, highest first: score, limit of its file, `path:line`, name. When whole listed files were measured, it then names each file whose highest score is below its limit, with the limit to set. It exits 0, or 1 when Biome could not run, a path does not exist or holds no checked file, or a file does not parse: a file with a syntax error has no scores, and an empty list would read as "nothing complex here". Biome runs once per given path, because with several it ignores one that matches nothing.
- Exports for the test: `scoresConfig(config)`, `readScores(paths)` and `looseLimits(config, scores)`.

The listing derives its config from `biome.json` at run time: no `overrides`, `maxAllowedComplexity: 1`, `**/` put before each include, after a leading `!!`, unless it is there already (`!!packages/line-client/assets` becomes `!!**/packages/line-client/assets`; `!!**/dist` stays). It is written to a temporary directory outside the repository, because a file inside would change the tree the gate hashes, and removed afterwards.

The JSON reporter is marked experimental. Only the listing and the release test read it; the check uses the exit code. Biome is pinned exactly, so the format changes only with a deliberate bump, which the test then judges.

The script and its test must not contain the keyword they search for, so they compose it, as `agent-policy.test.ts` does with `npm`.

**3. Wiring.** The `turn-end` command `complexity` is `node scripts/complexity.mjs --check`, without `dependsOn`. The gate guards a script named in a command by itself, so only `biome.json` is added to `testFiles`, after the tool's defaults. A test compares that list with `DEFAULT_TEST_FILES`, so a tool update that extends the defaults is noticed. `lint` becomes `eslint . && node scripts/complexity.mjs --check`; the CI counterpart of `complexity` is `pnpm run lint` in the job `check`.

**4. Guidance.** `AGENTS.md` carries the main message under "Code style" and the command under "Commands"; hard-wrapped paragraphs are rewrapped to make room, with no statement removed. The rule `repo-complexity-limit.md` lists the planning and apply skills in `skills` and has no gate: it informs and denies nothing.

## Risks / Trade-offs

- [A new function in a listed file may grow to that file's limit] → accepted in the issue.
- [An agent raises a limit or adds an entry before any failure; the gate flags only changes after one] → the release test accepts an entry only at the real score, the guidance forbids it, and the diff of `biome.json` shows it in review.
- [Lowering a limit after a failed run is flagged as well] → the guidance says to lower it in the same step as the code; else a reviewer that edited nothing accepts it.
- [A documentation file under the three folders cannot name the suppression keyword] → none does today.
- [A renamed listed file needs its entry renamed] → the check fails with the new path, and the release test names the old one.

## Migration Plan

None. Reverting the pull request removes everything.

## Open Questions

None.
