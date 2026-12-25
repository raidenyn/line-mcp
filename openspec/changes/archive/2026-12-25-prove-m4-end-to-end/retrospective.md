# Retrospective — prove-m4-end-to-end

## Wins
- The prototype of the plan applied without a change, and each test of it failed when broken (`progress`, task 1.1).
- The trial found what reading the skills had not: a question left out and counts that the agent made itself (`trial.md`).

## Misses
- The plan's rule for stated numbers was stricter than a model's ordinary wording; four runs failed it in small places.
- The fourth run was first recorded as passed; the branch review found three numbers that the check by hand had accepted.

## Plan deviations
- Three skill texts changed beyond the prototype, because trial runs failed without it.

## Skill/workflow compliance
- The review of the branch took three rounds; the owner decided the one open point.

## Surprises
- `figures.mjs` cannot see a number written as a word, and a small number often stands in an answer by chance.

## Promote candidates
- A check of a trial that reads numbers written as words, or a definition of "figure" in the task template.
