# Retrospective

> Describes the first version of this change, a CI job `verify-task-end`, which the owner replaced in the review of #219. The current design is in `brainstorm.md` and `design.md`.

## Wins
- Probing the gate in fresh clones before and after planning gave evidence for the job's design.
- The contract test failed first and the proof script ran the job's own commands from `ci.yml`.

## Misses
- The first plan had no build before the gate; a pull request that changes only a package test would have failed. The planning review found it.
- The first contract test missed a `matrix`, which renames the check. The apply review found it.

## Plan deviations
- The proof script and its output were committed apart (two commits, not one).

## Skill/workflow compliance
- TDD for the test and documentation tasks; reviews by a separate child on the model the owner named.

## Surprises
- A fresh checkout that changed nothing passes without `dist`, so the first probe looked complete.

## Promote candidates
- Probe a CI job with a change that exercises each conditional step, not only an unchanged checkout.
