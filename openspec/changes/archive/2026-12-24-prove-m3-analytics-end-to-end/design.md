## Context

Design is inline: `brainstorm.md` holds the approach, the decisions, the evidence and the constraints. The tests, the documents and
the script for real data exist as prototypes that pass against `origin/main` at 4fca988 (`prototype/`).

## Goals / Non-Goals

**Goals:**
- Each acceptance criterion of the task has a test or a recorded number.
- A filter field or a breakdown added later fails `contracts.test.ts` until it joins the combined test.

**Non-Goals:**
- A second copy of the edge cases that #223 to #225 test: limits, refusals, rounding, clock changes, other periods.
- A target for the time of an answer, or a change because of it.
- The owner's real classification: the labels of the real-data test are made by rule.

## Decisions

- **The expected figures come from the messages.** The scenario has one table with the text, the time, the amount and the category of each
  message. Small functions add it up; one figure is also written out by hand, so a mistake of these functions shows.
- **Fixed days where the answer must be fixed.** The week, the months and the restart use dates of 2026. Two requests depend on the clock,
  the running week and the days of the trip: their days are read from the answer, checked against the clock on both sides of a midnight, and
  the sums are made for these days.
- **Rows behind a figure are listed, not trusted.** The contract test calls `list_transactions` with the combined filter of every group, inner groups
  included, for each of the 22 filter fields and 12 breakdowns, and for two pairs of breakdowns.
- **`counts_in_totals: false` is tested by itself** with each breakdown: the case Nothing counts.
- **The real-data script shares no code with the product.** It decides from the fields of the rows which ones a filter selects, compares
  that with the list, adds hundredths of a baht up as whole numbers, and works out weeks, quarters, periods before, shares and averages by itself.
- **Only counts leave the real-data script.** An error is printed by its code, a difference by its kind and the names of the filter fields.

## Risks / Trade-offs

- [`contracts.test.ts` takes about 19 s alone, 15 s more than before] → the unit tests run files in parallel, so the whole suite grows by less.
- [The route counts of the scenario change when a later task adds a fetch] → a comment says where each request comes from.
- [The real data has one chat with one card and no income that counts] → the record names what had no real data, so M4 or the owner can add another chat.
- [The labels are not the owner's] → the record says so; the arithmetic does not depend on who chose them.
- [Real messages are in this thread's session and in the private folder] → the owner agreed to both; no file, commit, pull request or issue gets them.
