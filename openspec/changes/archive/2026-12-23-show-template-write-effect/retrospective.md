# Retrospective — show-template-write-effect

## Wins

- The effect is worked out in one place (`ledger/template-check.ts`) that the first and the confirming call share, so the token covers what was shown.
- Temporary mutations of the source showed which tests were weak.

## Misses

- A confirmation looked its idempotency key up after the checks of the write, so a retry of a saved write could be refused. The apply review found it (fixed in `fde771e`).
- Several scenarios had no test until that review.

## Plan deviations

- The dead `not_found` exception of `apply_preset` was removed; the preset is refused while the write is planned.
- A second look-up of the key was needed before the first state check, for concurrent confirmations with one key.

## Skill and workflow compliance

- Direct execution, then one apply review loop of 2 rounds, ending clean.

## Surprises

- The first call of a write refreshes the chat, which moved three counts in the smoke test.

## Promote candidates

- When an idempotent tool gains checks before its write, the replay look-up has to move ahead of all of them.
