# Retrospective — classify-by-merchant

## Wins
- The plan held tested diffs, so tasks 1.1 to 1.3 went red and green on the first run (`tasks.md` evidence).
- The review probed the compiled matcher and found the Greek sigma case that no test had.

## Misses
- A blank next to `*` had a test that pinned the behaviour but no sentence in the spec or guide.
- A spec sentence written for that pushed the requirement over the length limit of strict validation.

## Plan deviations
- None in the code. Commit messages name the session model, not the one in `plan.md`.

## Skill/workflow compliance
- Test first for every task; one whole-branch review and two re-reviews.

## Surprises
- Lower case of a capital sigma depends on the letter after it, so a `*` changes it.

## Promote candidates
- None.
