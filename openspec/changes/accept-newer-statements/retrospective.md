# Retrospective

## Wins
- The planned seams held: `compareVersions` and `automaticOf` stayed pure, and the existing switch ran unchanged for both ways. Whole-branch review: 0 critical, 0 high.
- The rehearsal with a real older build (handoff, "Older build") matched design § Migration Plan.

## Misses
- The skill part first put the rule for reviews that have to wait under the heading of allowed reviews, and its test checked that heading; the review found it.
- One reused-key test would have passed without the property it named; the review found it.

## Plan deviations
- None that changes behaviour; the implementer's calls were small (step-test columns, where the skill names the exception).

## Skill/workflow compliance
- Two lint fixes in tests after a failed verify were accepted by a non-editing reviewer (`verify-gate accept`).

## Surprises
- A test of the skill's text passes on the words wherever they stand in the part, so a test can fix a sentence in the wrong place.

## Promote candidates
- None.
