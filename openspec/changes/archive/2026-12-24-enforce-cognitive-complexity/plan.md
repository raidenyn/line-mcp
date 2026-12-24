Planning: detailed

# Cognitive Complexity Limit Implementation Plan

> **For agentic workers:** use superpowers:executing-plans and superpowers:test-driven-development for every task. Track progress in `tasks.md`; Task N here is the task with the number in its title.

**Goal:** Every function has a cognitive complexity limit of 15 that agents know in advance and every verification turn checks.

**Architecture:** `biome.json` holds the limit and the frozen files. `scripts/complexity.mjs` runs Biome for the check (`--check`) and for the score listing. The gate, `pnpm run lint` and a release test call that script.

**Tech Stack:** Biome 2.6.12, Node 24 ESM scripts, Vitest, the copied harness tools.

**Spec:** `specs/agent-verify-hooks/spec.md` and `design.md` in this folder; evidence in `brainstorm.md`.

## Global Constraints

- `@biomejs/biome` is exactly `2.6.12`, a root dev dependency. No other dependency.
- No change to production code, `eslint.config.js`, `.github/workflows/ci.yml`, `.agents/harness/` or `packages/line-client/assets/`.
- `AGENTS.md` has at most 200 lines.
- The text `biome-ignore` must not occur literally under `packages/`, `scripts/` or `tests/`: compose it as `['biome', 'ignore'].join('-')`.
- Run a red test with `pnpm exec vitest run <file>`, never with `./verify`: after a failed `./verify`, a changed test or gate file makes the next pass flagged.
- Commits follow Conventional Commits with the attribution line of the session. The pull request title is `build: enforce a cognitive complexity limit of 15 with Biome`: `feat` would cause a minor release without a product change.

## Dependencies between tasks

1.1 stands alone: until 2.1 nothing calls the script except its test. 2.1 needs its `--check`. 3.1 needs the `complexity` package script of 1.1. 3.2 describes 1.1 to 3.1. 4.1 needs all of them committed, because it clones the branch.

## Review Focus

- A path that Biome does not read (a typo, or `docs/`): the listing must fail and name it, not print an empty list. Tested in 1.1.
- `git` missing or failing in the suppression scan: the check must fail, not pass with an empty result. Tested in 1.1.
- An untracked new file with a suppression comment: it must be found before it is committed. Tested in 1.1, whose fixtures are all untracked.
- A tool update that extends the default list of guarded files: the copy in `.agents/harness.json` must not fall behind. Tested in 2.1.
- A listed file that is deleted or renamed: its entry must not stay unnoticed. Tested in 1.1 through `looseLimits`.

---

### Task 1.1: Check, frozen limits and score listing

**Files:**
- Create: `biome.json`, `scripts/complexity.mjs`
- Modify: `package.json` (dev dependency; script `"complexity": "node scripts/complexity.mjs"`), `pnpm-lock.yaml`, `.claude/settings.json` (allow `Bash(pnpm run complexity*)`)
- Test: `tests/release/complexity.test.ts`

**Interfaces, produced by `scripts/complexity.mjs`:**
- CLI: `node scripts/complexity.mjs --check` and `node scripts/complexity.mjs [path...]`, both in the current directory; exit codes and output as in `design.md`, Decision 2.
- `scoresConfig(config: object): object` — pure; does not modify its argument.
- `readScores(paths?: string[]): Array<{ path: string; line: number; name: string; score: number }>` — highest first; throws when Biome cannot run, when it processes no file for one of the paths (the message names the path), and on any diagnostic that is not this rule, for example a syntax error (with its path and message). One Biome run per path.
- `looseLimits(config: object, scores: ReturnType<typeof readScores>): Array<{ path: string; limit: number; highest: number }>` — pure; every `overrides` entry whose limit is not its file's highest score, or whose highest score is 15 or less. A file without a score has `highest: 0`.

- [ ] **Step 1:** `pnpm add -D -E -w @biomejs/biome@2.6.12`. Check with `git diff package.json pnpm-workspace.yaml` that one line was added and the workspace file did not change.
- [ ] **Step 2:** Write `tests/release/complexity.test.ts`. A helper makes a temporary folder (`mkdtempSync` in `os.tmpdir()`, removed in `afterEach`), runs `git init -q` there, writes a copy of the root `biome.json` with the `overrides` the test names, and starts the script with `spawnSync(process.execPath, [resolve('scripts/complexity.mjs'), ...args], { cwd })`. `source(n)` returns `export function f(a) { … }` with `n` lines `if (a === i) return i;`, which scores exactly `n`. Tests:

  | Test | Setup | Expected |
  | --- | --- | --- |
  | passes at 15 and fails at 16, in every checked folder | `source(15)`, then `source(16)`, in `packages/x/src/a.ts`, `packages/x/src/a.test.ts`, `scripts/a.mjs`, `tests/a.test.ts` | exit 0; exit 1 with `<file>:1` and `16` in the output |
  | does not check assets, dist or other folders | `source(16)` in `packages/line-client/assets/a.js`, `packages/x/dist/a.js`, `.agents/harness/a.mjs`, and a passing `scripts/a.mjs` | exit 0 |
  | holds a listed file at its limit | limit 18 for `scripts/a.mjs`; `source(18)`, then `source(19)` | exit 0; exit 1 |
  | rejects every suppression form | `source(16)` behind `// K lint/complexity/noExcessiveCognitiveComplexity: x`, `/* K lint: x */`, `/** K lint: x */`, `// K-all lint: x`, `// K-start lint: x`, `K` being the composed keyword | exit 1, output has `scripts/a.mjs:1` |
  | rejects a nested config | `{"root":false,"linter":{"enabled":false}}` as `packages/x/` + `biome.json`, `.biome.json`, `biome.jsonc`, `.biome.jsonc` | exit 1 and the path |
  | fails when git fails | no `git init`, `GIT_CEILING_DIRECTORIES` set to the parent folder | exit 1 |
  | lists the scores of a path | `scripts/a.mjs` `source(4)`, `scripts/b.mjs` `source(20)`, `tests/c.ts` `source(3)`; argument `scripts` | exit 0; `b.mjs` with 20 and limit 15 before `a.mjs` with 4, both with the name `f`; no `c.ts` |
  | names a limit that can go down | limit 30 for `scripts/a.mjs`, `source(20)`; argument `scripts/a.mjs` | exit 0; the output says to lower the limit to 20 |
  | fails on a path it cannot read | arguments `nosuch`; an existing `docs` folder; `scripts docs` with a good `scripts/a.mjs` | exit 1 and the path, each time |
  | fails on a file that does not parse | `let = = 3` in `scripts/a.mjs`; argument `scripts/a.mjs` | exit 1 and the path |

  And against the repository itself:

  ```ts
  it('freezes each listed file at its highest score', () => {
    const config = JSON.parse(readFileSync('biome.json', 'utf8'));
    expect(looseLimits(config, readScores())).toEqual([]);
  });
  it('reports a limit that is too high, too low, not needed or without a file', () => { /* pure: entries 20, 20, 20, 20 against highest 18, 22, 12, none → those four */ });
  it('runs one rule, pinned exactly', () => {
    // devDependencies['@biomejs/biome'] matches /^\d+\.\d+\.\d+$/;
    // rules equals { preset: 'none', complexity: { noExcessiveCognitiveComplexity: { level: 'error', options: { maxAllowedComplexity: 15 } } } };
    // formatter.enabled and assist.enabled are false; files.includes equals the five patterns of design.md, Decision 1;
    // every overrides entry equals { includes: [<one path without a wildcard>], linter: { rules: { complexity: {
    //   noExcessiveCognitiveComplexity: { level: 'error', options: { maxAllowedComplexity: <number> } } } } } }
  });
  ```

- [ ] **Step 3:** `pnpm exec vitest run tests/release/complexity.test.ts` → FAIL, the script does not exist.
- [ ] **Step 4:** Write `biome.json` as `design.md`, Decision 1, says, with `"overrides": []`, then `scripts/complexity.mjs`. The name of a function is the source text at the reported position when it is an identifier, else `(anonymous)`. Declare globals in a `/* global */` comment as the other scripts do.
- [ ] **Step 5:** `node scripts/complexity.mjs --check` → exit 1 with the functions above 15. Fill `overrides` from `readScores()`: 24 files expected at `a731f6c`, 44 functions. Compare with the table of the issue and commit what is measured.
- [ ] **Step 6:** `pnpm exec vitest run tests/release/complexity.test.ts && node scripts/complexity.mjs --check` → PASS. `git diff --stat origin/main -- packages` → empty.
- [ ] **Step 7:** `./verify`, then commit `build: add a cognitive complexity check with Biome`.

### Task 2.1: Gate, lint and guarded file

**Files:**
- Modify: `.agents/harness.json`, `package.json` (`lint`)
- Test: `tests/release/verify-entrypoint.test.ts` (`CI_COUNTERPARTS`), `tests/release/agent-policy.test.ts` ("runs the fast rung at turn end …")

**Interfaces:** consumes `node scripts/complexity.mjs --check`. Produces the gate command id `complexity`.

- [ ] **Step 1:** Change the tests.
  - `CI_COUNTERPARTS` gets `complexity: { gate: 'node scripts/complexity.mjs --check', ci: { check: ['pnpm run lint'] } }`. Because its CI form is indirect, assert `scripts.lint` is `` `eslint . && ${CI_COUNTERPARTS.complexity.gate}` ``.
  - `agent-policy.test.ts` expects the `turn-end` commands `['node', 'scripts/verify-changed.mjs']` and `['node', 'scripts/complexity.mjs', '--check']`.
  - New test there: `testFiles` equals `[...DEFAULT_TEST_FILES, 'biome.json']`, with `DEFAULT_TEST_FILES` imported from `.agents/harness/verify-gate/lib/guard.mjs`.
- [ ] **Step 2:** `pnpm exec vitest run tests/release/verify-entrypoint.test.ts tests/release/agent-policy.test.ts` → FAIL in these three places.
- [ ] **Step 3:** Add the command `{ "id": "complexity", "command": ["node", "scripts/complexity.mjs", "--check"] }` after `changed`, the `testFiles` list, and the new `lint` script.
- [ ] **Step 4:** The `Verify:` command of the task → PASS. `./verify` prints `complexity: passed in <n> ms`.
- [ ] **Step 5:** Commit `build: check cognitive complexity at every turn end and in lint`.

### Task 3.1: AGENTS.md and the hooked rule

**Files:**
- Create: `.agents/hooked-rules/repo-complexity-limit.md`
- Modify: `AGENTS.md`
- Test: `tests/release/agent-policy.test.ts`

- [ ] **Step 1:** Add a test that parses the rule with `parseRule` and expects its `skills` to contain `openspec-new-change`, `openspec-continue-change`, `openspec-ff-change`, `openspec-propose`, `openspec-update-change` and `openspec-apply-change`, its `gates` to be empty, and both the rule and `AGENTS.md` to contain `cognitive complexity`, `15`, `biome.json` and `pnpm run complexity`. Run it → FAIL.
- [ ] **Step 2:** Write the rule, pointer `Cognitive complexity of a function: at most 15; split it, never raise a limit`, body:

  ```text
  Every function in `packages/`, `scripts/` and `tests/` has a cognitive complexity of at most 15, tests included. Biome
  checks it at every turn end and in `pnpm run lint`.

  - Plan and write small functions. When one gets too complex, split it; never raise a limit in `biome.json` or add an entry.
  - Before you change a function, run `pnpm run complexity <path>`: it prints the scores and limits of that path.
  - Files listed in `overrides` of `biome.json` keep the limit given there, which may only go down. When you lower the
    highest score of such a file, lower its limit in the same step, or remove the entry at 15 or less.
  - Biome suppression comments and other Biome config files fail the check.
  ```

- [ ] **Step 3:** Edit `AGENTS.md`. Add to "Commands": `pnpm run complexity [path]  # cognitive complexity per function; limit 15, see Code style`. Add to "Code style" the first sentence of the rule, "split a function instead of raising a limit", the `overrides` sentence with "may only go down", and that suppression comments fail. Name the complexity check in rung 0 of the ladder and in the first bullet of "Agent hooks". Make room by rewrapping hard-wrapped paragraphs at about 110 characters, for example the fast-install and `LINE_API_BASE_URL` paragraphs, the paragraph below the ladder and the independent-review bullet; remove no statement.
- [ ] **Step 4:** `node .agents/harness/rule-engine/cli.mjs pointers` writes the pointer line. The `Verify:` command of the task → PASS, and `wc -l AGENTS.md` → at most 200.
- [ ] **Step 5:** Prove the delivery: feed the copied runtime (`.agents/harness/hook-runtime/claude.mjs`) a Claude Code hook event on stdin in which the `Skill` tool loads `openspec-apply-change`, with a fresh `session_id`, and look for the rule text in its output. Do the same for `openspec-ff-change`. Keep the output for 4.1.
- [ ] **Step 6:** `./verify`, then commit `docs: tell agents the complexity limit before they write code`.

### Task 3.2: Architecture document

**Files:** Modify `docs/ARCHITECTURE.md`, the paragraphs "Verification ladder" and "Agent hooks".

- [ ] **Step 1:** In "Verification ladder": `pnpm run lint` also runs `scripts/complexity.mjs --check`, what it covers, the frozen files in `biome.json`, the release test that keeps limits equal to the scores, and `pnpm run complexity`.
- [ ] **Step 2:** In "Agent hooks": the `turn-end` level has two commands. Replace "`testFiles` is unset, so the tool's built-in globs apply": it now holds these globs and `biome.json`.
- [ ] **Step 3:** The `Verify:` command of the task → PASS. Commit `docs: describe the complexity check in the architecture guide`.

### Task 4.1: Proof in a scratch clone

**Files:** Modify `openspec/changes/enforce-cognitive-complexity/handoff.md`.

- [ ] **Step 1:** Clone the branch into the scratchpad, `git fetch` its `origin/main` so the base resolves, run `pnpm install --frozen-lockfile` and `pnpm run build`, then `./verify` → exit 0. Note the time of `complexity`.
- [ ] **Step 2:** Add an untracked `scripts/probe.mjs` with a function that scores 16. `./verify` and `pnpm run lint` → both exit 1 and name the file.
- [ ] **Step 3:** Raise the limit of the rule in `biome.json` to 16. `./verify` → exit 1, `this pass does not count` and `biome.json`. Restore both files.
- [ ] **Step 4:** In a fresh clone, or after an unflagged pass, add one nested `if` to the function at `packages/line-client/src/signer.ts:73` → `node scripts/complexity.mjs --check` exits 1 with a score above 18.
- [ ] **Step 5:** Write the outputs, the delivery proof of 3.1 and the time into `handoff.md`, remove the clones, run `./verify`, commit `docs(openspec): record the proof of the complexity check`.
