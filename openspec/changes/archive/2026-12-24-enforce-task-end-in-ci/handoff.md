# Handoff — enforce-task-end-in-ci

## Change

- Change id: `enforce-task-end-in-ci`
- Change folder: `openspec/changes/archive/2026-12-24-enforce-task-end-in-ci/`

## State

- The owner replaced the CI job by a drift test (`brainstorm.md`, Key Decisions). The work is done; pull request #219 is open.
- Tasks: `3` of `3` complete

## Verified

In a scratch clone of `6dcb457`, with a frozen install and a build. No broken commit was made or pushed.

| Change in the clone | Command | Result |
| --- | --- | --- |
| none | `pnpm exec vitest run tests/release/verify-entrypoint.test.ts` | exit 0, 14 passed |
| new command in the `task-end` gate | same | exit 1 |
| smoke step removed from `ci.yml` | same | exit 1 |
| `if: false` on the lint step | same | exit 1 |
| new folder in `verify:tests` | same | exit 1 |
| unused constant in a script | `pnpm run lint` | exit 1 |
| spec without requirements | `pnpm exec openspec validate --all --strict` | exit 1 |
| failing smoke test | `pnpm run test:smoke` | exit 1, 1 failed, 96 passed |

After the head review, with the same test: a new command in `verify`, a new folder only in `verify`, and a new folder only
in `UNIT_PATHS` each give exit 1.

## Remaining

- The pull request: title and description of the current version, checks, head review, then the owner merges it. No ruleset change is needed.

## Risks

- The test does not read the ruleset of `main`. If `check`, `smoke`, `docker` or `pack-line-client` is taken out of it, the rule `repo-auto-merge.md` is wrong.
