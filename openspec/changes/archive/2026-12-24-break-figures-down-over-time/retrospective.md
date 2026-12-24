# Retrospective — break-figures-down-over-time

## Wins

- A throwaway prototype before the proposal settled the design: the apply phase was transcription, every task red then green,
  and the gate passed on the first run.
- The prototype found a real difference between the clock's day and the period filter's day (`America/St_Johns`).

## Misses

- The first time breakdown after a start blocks for about 0.7 s per 1,000 days, more than the prototype's single number suggested.
- No test puts several tags under `tag` as the second breakdown.

## Plan deviations

- None. The plan's code blocks were used as written.

## Skill and workflow compliance

- TDD per task; one Batched planning review and one whole-branch review, both clean of critical and high findings.

## Surprises

- A transaction can carry at most 20 tags, so the planned test of a too large tag answer needed three days of transactions.

## Promote candidates

- Keep one `Intl.DateTimeFormat` per timezone in `ledger/dates.ts`; it would speed the period filter too.
