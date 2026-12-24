Planning: detailed

# Enforce `./verify task-end` in CI: Implementation Plan

> Describes the first version of this change, a CI job `verify-task-end`, which the owner replaced in the review of #219. The current design is in `brainstorm.md` and `design.md`.

> **For agentic workers:** implement task by task in this session (Execution: direct in `brainstorm.md`). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A CI check `verify-task-end` runs the pre-PR gate itself, so that `main` can require it.

**Architecture:** One more job in the CI workflow calls the repository's own gate command. Contract tests in `tests/release` hold the job to that. The documentation ties the check's name to the gate.

**Tech Stack:** GitHub Actions, Vitest 4, the `yaml` package (already a dev dependency), POSIX shell.

**Spec:** `design.md`, `specs/agent-verify-hooks/spec.md` and `brainstorm.md` in this folder.

## Global Constraints

- The job id is `verify-task-end`; its command is exactly `./verify task-end`.
- `.agents/harness/` and `openspec/schemas/superspec/procedures/project-checks.md` do not change. No existing job is removed or renamed.
- `AGENTS.md` stays at 200 lines or fewer.
- No new dependency.
- Run `./verify` after each task. Commits follow Conventional Commits and end with the attribution line of the session.
- Tick the box in `tasks.md` with `(evidence: <check> at <short commit>)`.

## Review Focus

- The job is skipped by a condition: a skipped required check counts as passed. Task 1 tests that there is no `if` or `needs`.
- A failure is hidden by `continue-on-error` or by a longer shell command. Task 1 tests both.
- A pull request that changes only a package test: `changed` needs `dist`, which a fresh runner does not have. Task 1 tests that the build comes before the gate, and Task 3 runs the case.
- A shallow checkout: `origin/main` has no merge base, and `verify-changed.mjs` then warns and compares with HEAD. Task 1 tests `fetch-depth: 0`.
- The check gets another name through `name:`, and the ruleset waits for a check that never comes. Task 1 tests that `name` is unset.
- The gate on a slow runner: see "Pull request evidence".

Order: Task 2 names the job of Task 1, and Task 3 reads its commands from `ci.yml`. The tree is green after each task.

---

### Task 1 (tasks.md 1.1): CI job

**Files:**
- Modify: `.github/workflows/ci.yml` (new job after `check`)
- Test: `tests/release/verify-entrypoint.test.ts`, `tests/release/package-manager.test.ts`

**Interfaces:**
- Produces: the job `verify-task-end`; its last step has `run: ./verify task-end`.

- [ ] **Step 1: Write the failing test** in `describe('verification entrypoints')` of `verify-entrypoint.test.ts`. Widen the local `Workflow` type for the fields used.

```ts
it('runs the full gate as its own CI check that cannot be skipped', () => {
  const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as Workflow;
  expect(ci.on).toEqual({ pull_request: { branches: ['main'] }, push: { branches: ['main'] } });

  const job = ci.jobs['verify-task-end'];
  // The ruleset of `main` knows the check by the job id; a skipped job would count as passed.
  for (const key of ['name', 'if', 'needs', 'continue-on-error']) expect(job, key).not.toHaveProperty(key);
  const steps = job.steps ?? [];
  for (const step of steps) {
    expect(step).not.toHaveProperty('if');
    expect(step).not.toHaveProperty('continue-on-error');
  }
  // The gate compares with origin/main.
  expect(steps[0].uses).toBe('actions/checkout@v7');
  expect(steps[0].with).toEqual({ 'fetch-depth': 0 });
  // `changed` loads packages from dist before the gate builds them.
  expect(steps.slice(-3).map((step) => step.run)).toEqual([
    'pnpm install --frozen-lockfile',
    'pnpm run build',
    './verify task-end',
  ]);
});
```

- [ ] **Step 2:** In `package-manager.test.ts`, test "sets up pinned pnpm before node and installs frozen in every job", add `'verify-task-end': 'pnpm install --frozen-lockfile'` to the expected jobs of `ci.yml`.
- [ ] **Step 3: See both fail**

Run: `pnpm exec vitest run tests/release/verify-entrypoint.test.ts tests/release/package-manager.test.ts`
Expected: 2 failed, both because the job is missing.

- [ ] **Step 4: Add the job** after `check`. The setup steps are those of `check`, without gitleaks.

```yaml
  # The documented pre-PR gate itself, so that the ruleset of `main` can require
  # it and CI cannot drift from it. The commands are in .agents/harness.json
  # (verify-gate.gates.task-end). The job id is the name of the check: keep it,
  # and add no condition, because a skipped job counts as passed.
  verify-task-end:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          # The gate compares with origin/main.
          fetch-depth: 0

      - uses: pnpm/action-setup@v6

      - uses: actions/setup-node@v7
        with:
          node-version-file: .nvmrc
          cache: pnpm

      - run: pnpm install --frozen-lockfile

      # The gate's first step runs tests that load packages from dist, and
      # builds only when package sources changed.
      - name: Build
        run: pnpm run build

      - name: Pre-PR gate
        run: ./verify task-end
```

- [ ] **Step 5:** Run the command of Step 3. Expected: all pass. Run `./verify`.
- [ ] **Step 6: Commit:** `ci: run ./verify task-end as its own check`

### Task 2 (tasks.md 2.1): Documentation

**Files:**
- Modify: `AGENTS.md` (paragraph after the table of the verification ladder), `README.md` (section CI), `docs/ARCHITECTURE.md` (entries "Verification ladder" and "Agent hooks")
- Test: `tests/release/verify-entrypoint.test.ts`

- [ ] **Step 1: Write the failing assertion** in "documents the verification ladder and its measured rungs". Whitespace is collapsed because the sentence wraps.

```ts
expect(guide.replace(/\s+/g, ' ')).toContain('The CI check `verify-task-end` is the CI form of `./verify task-end`');
```

Run: `pnpm exec vitest run tests/release/verify-entrypoint.test.ts`. Expected: 1 failed.

- [ ] **Step 2: `AGENTS.md`:** replace the sentence "CI keeps the existing verbose jobs (`check`, `smoke`, `docker`, `pack-line-client`)." by the text below and wrap the paragraph again. It has 5 lines now and must not get longer; wrapped at 80 columns it fits.

```text
The CI check `verify-task-end` is the CI form of `./verify task-end`; the other CI jobs stay verbose.
```

- [ ] **Step 3: `README.md`:** "four parallel gate jobs" becomes "five parallel gate jobs". Add after the `check` entry:

```text
- **verify-task-end** — `pnpm install --frozen-lockfile` → `tsc -b` → `./verify task-end`: the documented pre-PR gate itself, with the commands of `.agents/harness.json`. It repeats steps of `check` and `smoke`, so that CI cannot drift from the gate.
```

- [ ] **Step 4: `docs/ARCHITECTURE.md`:** in "Verification ladder", the last sentence becomes "Agent-facing rungs use `--reporter=dot`; CI runs the gate as the `verify-task-end` job and keeps the verbose per-job output of the others." In "Agent hooks", "adds the pre-PR checks and runs only by hand, `./verify task-end`" becomes "adds the pre-PR checks and runs by hand, `./verify task-end`, and in the CI job `verify-task-end`".
- [ ] **Step 5:** Run the Verify command of 2.1 and `wc -l AGENTS.md`. Expected: pass, at most 200. Run `./verify`.
- [ ] **Step 6: Commit:** `docs: name the CI form of ./verify task-end`

### Task 3 (tasks.md 3.1, 3.2): Proof

**Files:**
- Create: `openspec/changes/enforce-task-end-in-ci/tools/gate-breaks.sh`
- Modify: `openspec/changes/enforce-task-end-in-ci/handoff.md`

- [ ] **Step 1: Write `gate-breaks.sh`** (bash, `set -u`). It finds the repository with `git rev-parse --show-toplevel` from its own folder, because archiving moves it. It works only below a `mktemp -d` folder, which it removes at exit, and changes nothing in the repository.
  - Read the commands: every `run` of `jobs['verify-task-end']` in `ci.yml`, in order, with `node -e` and the `yaml` package. Stop when there are not exactly three.
  - Run the cases `lint` and `tests` at the same time, then `pass` alone. For each: `git init` a folder, fetch HEAD and `refs/remotes/origin/main` of the repository into the same ref, check out HEAD detached, set a local `user.name` and `user.email`, write the case's change, commit it as `test: probe the gate`, then run the commands with `bash -e`.
  - Case `lint`: `scripts/probe.mjs` with `const unused = 1;`. Expect a non-zero exit and the line `lint: failed`.
  - Case `tests`: a failing `tests/smoke/probe.test.ts` (`expect(1).toBe(2)`) and `openspec/specs/probe-break/spec.md` with a Purpose and no requirements. Expect a non-zero exit and the lines `openspec: failed` and `tests: failed`.
  - Case `pass`: a comment line at the end of `packages/line-mcp/src/auth/oauth-router.test.ts`. Expect exit 0 and the lines `changed: passed` and `verify: task-end passed`.
  - Print per case the exit code, the time and the outcome lines. Exit 0 only when all three cases ended as expected; else print the log and exit 1.
- [ ] **Step 2:** Commit, then run it with a timeout of 600 s. Expected: exit 0 after about 3 to 4 minutes.
- [ ] **Step 3:** Write the command and its output to `handoff.md`, tick 3.1 and commit: `test: prove that a broken step fails the gate job`
- [ ] **Step 4:** Run `./verify task-end` on the clean checkout (timeout at least 320 s). Expected: `verify: task-end passed`. Tick 3.2 and commit.

---

## Pull request evidence

Finalize puts this into the pull request; none of it is a task, because it needs the pull request or the owner.

- Title: `ci: run ./verify task-end as a check on main`. The body closes #218 and gives each acceptance criterion with its evidence.
- The URL and duration of the `verify-task-end` job on this pull request, and the time the gate step took. Above 200 s: set `verify-gate.gates.task-end.timeoutSeconds` to 600 in `.agents/harness.json` and update the "320 s" in `AGENTS.md` and `.agents/hooked-rules/repo-pr-verified.md` to 620.
- The owner's step after the merge: repository Settings → Rules → Rulesets → `default` → "Require status checks to pass" → add `verify-task-end`, source GitHub Actions. Proof: `gh api repos/raidenyn/line-mcp/rules/branches/main` lists it.
- `Auto-merge not armed: verify-task-end is not enforced by the base branch`. The owner merges this pull request.
- Proposed new task: take the steps out of `check` and `smoke` that `verify-task-end` repeats.
