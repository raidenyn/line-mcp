## Design Summary

Issue #218: agents leave auto-merge off, because the ship flow arms it only when `main` enforces every check the repository documents as required, and nothing says which required check is `./verify task-end` (seen on #215, where every check was green). The required checks `check`, `smoke`, `docker` and `pack-line-client` already run all of the gate and of `verify:all`. A hooked rule now says so when an agent creates or readies a pull request, and a release test fails when a command or suite of either has no counterpart in those jobs.

The first version of this change added a CI job `verify-task-end` that ran the gate itself. The owner replaced it during the review of pull request #219 (Key Decisions).

## Outcome

Outcome: ready
Authority: issue #218, the task file of this run, settles the scope and the acceptance criteria. It leaves the job name open; `openspec/decision-policy.md` lets the agent decide names.
Assumptions of the first version (checked 2026-12-24 on `5d5eafd`, 6 cores, Node 26.15.1):
- The task matches `main`: the ruleset requires `docker`, `check`, `smoke`, `pack-line-client` and `commit-policy`, and none runs the gate. `gh api repos/raidenyn/line-mcp/rules/branches/main`.
- The gate works in a fresh checkout with a detached HEAD and only `refs/remotes/origin/main`, as `actions/checkout` leaves it. Probe: new clone of `origin/main`, frozen install, `./verify task-end`: exit 0 in 102 s. There `changed` finds no changed files, as on a push to `main`, and all other steps still run.
- The gate needs a build before it in a fresh checkout. Its first step, `changed`, runs tests that load packages from `dist`, but builds only when package sources changed. Probe: the merged commit `61328a1` (#214), which changes only a package test, against its parent in a new clone: without a build `changed` fails with `Failed to resolve entry for package`; after `pnpm run build` the whole gate passes. The first probe missed this because nothing had changed.
- The gate works on a merge commit, the form of a pull request run, and a broken step fails it. Two probes with a deliberate break: an unused constant in a script gives `lint: failed`, exit 1 in 34 s; an invalid spec and a failing smoke test give `openspec: failed` and `tests: failed`, exit 1 in 102 s. In the second, `changed` passed.
- 300 s should be enough on a GitHub runner. In the latest CI run on `main` the same work took about 60 s: lint 9 s, build 4 s, unit suites 31 s, smoke with its build 17 s. The job of this task's pull request gives the real number.
Constraints:
- No change to `project-checks.md` or to `.agents/harness/`; the local gate stays; no required check is removed or renamed (issue #218).
- `AGENTS.md` is at its limit of 200 lines (`instruction-files.root.cap` in `.agents/harness.json`), so its edit adds no line.
- Every CI job sets up pnpm before Node and installs once with `--frozen-lockfile` (`tests/release/package-manager.test.ts`).
- A structural change updates `docs/ARCHITECTURE.md` in the same pull request; each task has a `Verify:` line; Conventional Commits (`AGENTS.md`).
- `./verify` after each logical step, `./verify task-end` before the pull request (`AGENTS.md`).

## Approach and alternatives

Name the existing required checks as the enforced form of the gate, and test that they stay complete. Rejected:

- **A job that runs `./verify task-end`** (the first version). It repeats `check` and `smoke`, runs their work one after another in one job, and needs the owner to change the ruleset after the merge.
- **Naming the checks without a test.** Nothing would keep them equal to the gate when `.agents/harness.json` changes, and auto-merge would then rest on a false statement.

## Key Decisions

- Owner, 2026-12-24, in the thread of pull request #219: "go with C: keep the split jobs and add the drift test". This replaces the job that issue #218 asked for. The purpose, in the owner's words: agents do not merge pull requests because the gate does not run on `main`; "we need to find a way how to avoid the issue in the future".
- Owner, same thread: "Can we put the suggestions to hooked rules instead of explode agents.md?" So the statement is the rule `.agents/hooked-rules/repo-auto-merge.md`, delivered after `gh pr create`, `ready` and `merge`; `AGENTS.md` gets only the generated pointer. `verify:all` is included: for a Docker or packaging change it is a documented check too.
- The test holds a table from each gate command to its CI commands, because the names differ. It compares the table with `.agents/harness.json`, `package.json` and `ci.yml`.
- `ci.yml` and the ruleset do not change. The test cannot see the ruleset; removing one of these checks there would make the rule false.

## Work decisions

Design: inline — one test table and one rule text; nothing is left that two implementers would do incompatibly.
Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning.
Execution: direct — three small tasks that share files and depend on each other.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the approach is proven by probes, and the change is one test, one rule and texts.
- Reversible: holds — no removed or renamed requirement and no migration; the test and the rule can be removed again. The ruleset does not change.
- No staged review required: holds — no planned work falls under an Ask or Stop row, and the owner asked for no staged review.

Re-check: holds
Batched review: 2 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode `batch` (criteria).
- Re-check: holds
- Batched review: 2 rounds, clean. Round 1 found that the job must build before the gate (critical, reproduced and fixed).
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The branch is the conductor's `fix/218-…`, not a fresh `ci/<topic>` branch.
- Apply, whole-branch review of the first version (its job and script are gone): clean in 2 rounds (0 critical, 0 high; round 1 had 3 low). Fixed: the contract test now allows only the job's two keys. Deferred: `gate-breaks.sh` reads `ci.yml` from the working tree but clones `HEAD`; the timing of this pull request understates a dependency bump.
- The rule also covers `verify:all`, which the owner did not ask for.
- The archived files of this change were rewritten in place for the owner's decision, not put in a second change. `plan.md`, `apply.md`, `verify.md` and `retrospective.md` keep the first version, with a note.
- Head review of the first version, round 1: 0 critical, 0 high, 1 low (`handoff.md` was out of date), fixed.
- Head review of the current version, round 1: 0 critical, 1 high, 2 low, all fixed. High: the test did not compare the `verify` script, so `verify:all` could drift.

## Open Questions

None.
