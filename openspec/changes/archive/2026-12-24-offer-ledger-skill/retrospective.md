# Retrospective

## Wins
- The prototype of planning (texts, tests, helper as patches) applied cleanly; the whole-branch review found 0 critical and 0 high.
- Two live offer trials on Claude Code showed the yes and the no path with the real words of the instructions.

## Misses
- `trial.md` first said that OpenCode "loads" the skill; it only listed it in the runs of this branch. The review caught it.
- A first "break the skill" check did not change the file and passed without testing anything; the grep count showed it.

## Plan deviations
- `prototype/opencode.sh` got a `REQUEST` variable, to ask the list of skills.

## Skill/workflow compliance
- Executor `executing-plans` with test-driven development; one reviewer at the end.

## Surprises
- The free OpenCode model did not use the installed skill for the report, and once offered to install it although it had it.

## Promote candidates
- None.
