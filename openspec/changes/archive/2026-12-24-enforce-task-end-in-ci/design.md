## Context

The evidence, the rejected alternatives and the constraints are in `brainstorm.md` (Design: inline).

## Goals / Non-Goals

**Goals:**
- An agent that settles auto-merge is told by a hooked rule that `main` enforces the documented gates.
- That statement stays true: a gap between the gate and CI fails a test, locally and in `check`.

**Non-Goals:**
- Changing the ruleset, the CI jobs or what the gate runs, or dropping the local run.
- Checking the ruleset itself.

## Decisions

The decisions are in `brainstorm.md`, Key Decisions. Applied to the files:

1. `CI_COUNTERPARTS` in `verify-entrypoint.test.ts` maps each command id of both gate levels to its exact command and to the CI commands per job. The test compares ids and commands with `.agents/harness.json`.
2. `changed` maps to the whole lint, build and unit suites, of which it runs a part.
3. The test folders of `verify:tests` must equal those of `test:unit` and `test:smoke` together. `verify` must hold exactly the gate's lint, build, validation and suites, and the folders of the fast level must equal those of `test:unit`. The commands of `verify:all` must equal `verify` plus those of `docker` and `pack-line-client`.
4. Each such job has only the keys `runs-on` and `steps`, and each counterpart is a line of a step without `if` or `continue-on-error`. A skipped job would count as passed for a required check.

## Risks / Trade-offs

- [The table must be edited together with the gate] → intended: the edit is the moment to update CI.
- [The owner removes one of the checks from the ruleset] → not detected by a test; the rule names the checks it relies on.

## Migration Plan

None. The statement holds as soon as it is on `main`.
