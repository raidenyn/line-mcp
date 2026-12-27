# Retrospective — compare-bank-statements

## Wins
- The pairing is a pure function; the whole-branch review found no critical defect and probed it directly (`apply.md`, review round 1).
- Task order 1.1 → 3.1 held; no task was reopened.

## Misses
- Both high findings came from inputs the task tests did not have: yen amounts printed with `.00`, and a duplicate of an already paired alert.
- The speed test has no unread messages, so it does not show the deferred cost of many of them.

## Plan deviations
- Four executor rulings and one in the review fix; they are under "Decided without you" in `brainstorm.md`.
- The size estimate of the task (~750 lines, 12 files) was far too low, mostly because of tests (39 files, about 3,300 added lines).

## Skill/workflow compliance
- `./verify` gated commits on a piped exit status once, so a failed run was committed; a rerun passed. Gate on the real exit status.

## Surprises
- The first fix for duplicates was too broad and an existing scenario caught it.

## Promote candidates
- Put "amount printed in a form the currency does not need" into the review focus of features that read amounts out of messages.
