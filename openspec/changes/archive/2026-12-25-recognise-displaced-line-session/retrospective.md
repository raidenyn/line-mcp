# Retrospective

**Wins**
- The log line of task 1.1 gave the answer in one call: HTTP 400, code 10051, nested code 8.
- The rule table of design D5 was written before the live result, so the result needed no new decision.
- The real account showed what no mock had: the ledger did not read the bank's flex messages (issue #243, fixed by pull request #244).

**Misses**
- The plan started with a wait of 24 hours for one observation. The owner shortened it and then ended it.
- The hand-off held more detail about the owner's data than the task allows, counts only and nothing that identifies anyone. The review found it.

**Plan deviations**
- The first acceptance criterion is not met as written: 3 timer fetches in 3 hours and 30 minutes instead of 24 hours. See `evidence.md`.

**Skill/workflow compliance**
- Per-artifact reviews, three catch-up reviews after revisions, a whole-branch review of two rounds.

**Surprises**
- LINE asks for no refresh of a displaced session, and the numbers are those on which LINE's own extension signs its user out.

**Promote candidates**
- Use the served skills on real data early in a milestone, not at its end.
