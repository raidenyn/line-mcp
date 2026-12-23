## Context

The table in `proposal.md` is agreed. This change carries out its rows for PR 1; rows for PR 2 and the board follow it.

## Goals / Non-Goals

**Goals:** the six tools of release v5.0.0 installed and checked in CI; husky and commitlint gone with the same verdicts;
an agent cannot push or propose unverified work.

**Non-Goals:** the Superspec migration, `superspec-guards`, `conductor-guards` and the board; product code.

## Decisions

- **D1 Source.** Install from the assets of `harness-setup` at tag `dist-v5.0.0`, which the published marketplace names.
- **D2 Levels.** `turn-end` is one command, `scripts/verify-changed.mjs`, limit 60 s: a one-file package edit took 12 to
  14 s, over the default 10 s. It is not split, because lint, `tsc -b` and the tests depend on each other. `task-end` has
  `lint`, `openspec`, `instructions`, `rules` and `tests`, limit 300 s. `tests` builds first, because the gate cannot see
  a missing `dist`, and waits for `changed` and `lint`, because some tests are sensitive to load.
- **D3 Hooks.** `prepare` is one inline `git config` line that never fails an install. It cannot call a script file: the
  Docker builder installs with only the manifests present.
- **D8 Merge commits.** `lint --range` skips them, so `scripts/lint-merge-messages.mjs` checks theirs in CI.
- **D4 Base of the checks.** `commit-policy` runs the checker of the checkout under test, as it did with commitlint. A
  pull request could weaken it; the code owner reviews every path.
- **D5 `commit-types`.** A repository file of that name replaces the shipped one, whose types include `style` and `revert`.
- **D6 Cap.** `AGENTS.md` may have 200 lines. It had 187 and now has 200: the pointer block and the notes that import mode
  moved out of `CLAUDE.md` came in, prose went out. The cap
  stops growth, and lowering it is separate work.
- **D7 Protected paths.** One repository rule for product and secret paths; `.agents/harness/` by the shipped rule.

## Risks / Trade-offs

- [Shared `core.hooksPath`] → agreed as L3; CI repeats both checks.
- [A gate pattern misses a wrapped command] → CI is the backstop; the engine documents the forms it misses.
- [`task-end` leaves tracked files changed] → the run would record nothing; checked by running it.
