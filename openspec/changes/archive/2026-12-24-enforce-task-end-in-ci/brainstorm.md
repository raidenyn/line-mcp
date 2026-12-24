## Design Summary

Issue #218: `main` cannot enforce the documented pre-PR gate `./verify task-end`, because no CI job runs it. So the ship flow never arms auto-merge. A new job `verify-task-end` in `.github/workflows/ci.yml` installs, builds and runs `./verify task-end` on pull requests to `main` and on pushes to `main`. `AGENTS.md` names the check as the CI form of the gate. After the merge, the owner adds it to the ruleset of `main`.

## Outcome

Outcome: ready
Authority: issue #218, the task file of this run, settles the scope and the acceptance criteria. It leaves the job name open; `openspec/decision-policy.md` lets the agent decide names.
Assumptions (checked 2026-12-24 on `5d5eafd`, 6 cores, Node 26.15.1):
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

A separate job that runs the gate's own command. Rejected:

- **A step in `check`.** That check also covers other things, and an agent could not match its name to the gate.
- **Declaring `check` and `smoke` together equal to the gate.** Nothing would keep them equal when `.agents/harness.json` changes.

## Key Decisions

- The job id, and so the check name, is `verify-task-end`. The job has no `name:`, like the others.
- The checkout uses `fetch-depth: 0` and the default ref. For a pull request that is the merge with `main`; the ruleset requires branches to be up to date, so at merge time its tree is the head's tree.
- The job runs `pnpm run build` before the gate. Rejected: building in `verify-changed.mjs` when `dist` is missing, because that changes the local fast level.
- The 300 s limit stays. If the job of the pull request needs more than 200 s for the gate step, the limit in `.agents/harness.json` is raised to 600 s in the same pull request. No `timeout-minutes`: the gate ends itself.
- The job repeats steps of `check` and `smoke`. Removing them there is proposed in the pull request as its own task.
- Proof that a break fails the job: a script takes the commands from the job in `ci.yml`, runs them in scratch clones with a break, and expects a failure of the broken steps. It also expects a pass for a change to a package test only. A contract test makes sure that nothing in the job hides that exit code. No broken commit is pushed, because `AGENTS.md` asks for a passing gate before each update of a pull request.

## Work decisions

Design: inline — one job with a fixed name, command and checkout; nothing is left that two implementers would do incompatibly.
Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning.
Execution: direct — three small tasks that share files and depend on each other.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the approach is proven by probes, and the change is one job, its tests and texts.
- Reversible: holds — no removed or renamed requirement and no migration; the job can be removed again. The ruleset is changed by the owner, outside this change.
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
- The check is named `verify-task-end`.
- The branch is the conductor's `fix/218-…`, not a fresh `ci/<topic>` branch.
- Apply, whole-branch review: clean in 2 rounds (0 critical, 0 high; round 1 had 3 low). Fixed: the contract test now allows only the job's two keys. Deferred: `gate-breaks.sh` reads `ci.yml` from the working tree but clones `HEAD`; the timing of this pull request understates a dependency bump.
- Head review, round 1: 0 critical, 0 high, 1 low (`handoff.md` was out of date), fixed.

## Open Questions

None.
