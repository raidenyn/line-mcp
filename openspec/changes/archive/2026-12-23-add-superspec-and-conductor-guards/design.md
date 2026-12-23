## Context

Six harness tools are installed. The Superspec migration on this branch added `superspec-guards`, the reminder rule and
the stop `superspec-finalize-pending`. The approach and its evidence are in `brainstorm.md`.

## Goals / Non-Goals

**Goals:** both guard tools installed from the release, their rules on, their copies checked in CI, their behaviour in
the specs.

**Non-Goals:** onboarding the board, a `head-review` CI workflow, and any change to the copied files.

## Decisions

- **D1: shipped rules by name.** `rule-engine.rules` gains `conductor-run` and `head-review-ready`, and `stops` gains
  `conductor-phase-open`. See Key Decisions in `brainstorm.md` for what stays off.
- **D2: one test pins the settings.** `tests/release/agent-policy.test.ts` already compares the lock with the tools and
  the CI job. Its list grows to eight, and a new case pins the rules and stops.
- **D3: no line is dropped from `AGENTS.md`.** Two pointer lines would pass the cap of 200, so prose is rewrapped.

## Risks / Trade-offs

- [The head review line is written by the agent itself] → it stops an accidental merge; `main` still needs the owner's approval.
- [The gate needs `gh` and the network] → it denies with its own text, and the owner can run the command by hand.
- [Open sessions keep the old rules] → restart the hosts, as the pull request says.
