# Retrospective

## Wins
- Probing Biome before planning found two ways past the limit (suppression comments, nested configs), so the check was designed to stop them from the start.
- The proof runs in a scratch clone showed what the gate really does with a raised limit.

## Misses
- The check did not exclude checkouts inside the checkout: a worktree under `.claude/worktrees/` would have failed every turn end. The apply review found it.
- `git grep -I` let a suppressed function in a binary-looking file pass, and `.tsx`/`.jsx` were not checked. The apply review found both.

## Plan deviations
- The limits were measured again with the script and match the issue's table per file.
- `superpowers:executing-plans` was not invoked; the tasks were done from `plan.md`.

## Skill/workflow compliance
- Test-driven for tasks 1.1, 2.1, 3.1 and the review fixes; independent reviews on the owner's model.

## Surprises
- One `packages/bank-mcp` test failed once in `./verify task-end` and passed on the next run of the same tree.

## Promote candidates
- When a check runs a tool over the repository root, test it with a second checkout inside it.
