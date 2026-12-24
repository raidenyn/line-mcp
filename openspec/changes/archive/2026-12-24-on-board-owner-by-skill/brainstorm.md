## Design Summary

A new skill, `line://skills/on-board-owner`, says how an agent sets the ledger up with its owner: ask what only the owner knows, add the
chats of the banks, import older history, show what each template reads before it is saved, settle the most frequent merchants, name the
accounts, and review the first months by `daily-report`. It can stop after any step; a later session reads from the ledger which step is next.
No tool changes. The guide of `complete_import` gets the description of its answer. The helper of the Skill trial gets two scenarios.

Input: task `expense-ledger/m4-agent-skills/10`, https://github.com/raidenyn/line-mcp/issues/235.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`), which
`openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at f9c718c): no scope, criterion, dependency or contract has to change.

- Prerequisites: #231 (PR #238: index, Report wording, Skill check, helper), #233 (PR #240: `identify-merchant`) and #234 (PR #241: `daily-report`) are closed and merged. "Ready to start when" has no conditions.
- Every starting point is where the task says. Two facts differ in detail:
  - `list_chats` of the mock names only the group chat `Mock Bank Group`, not the ledger chat of `fixtures.ts`. The smoke tests hold that list exactly, so the trial uses the group chat, which has bank messages too, and `fixtures.ts` stays as it is.
  - The guide of `complete_import` does not describe its answer, but the review start comes from `date_range` in it, and the Skill check accepts a name only when a definition or a guide has it. The guide gets a paragraph "Result".

Assumptions, tested in a throwaway clone of f9c718c outside the worktree (Claude Code 2.1.355, `claude-opus-5-6`, only mock data):
- An agent finds and follows the skill without a word about it — 4 of 4 new sessions loaded `expense-ledger`, the index and `on-board-owner`.
- It asks for the chat, the base currency (never to be changed), the timezone and older history in one message, and stores nothing before the answer — 3 of 3 new ledgers.
- It shows examples of each template before saving, and saves after the yes — 2 of 2. With two templates the token of the second is old after the first was saved: it asked for the effect again and confirmed it without a new question, as the skill says.
- A new session goes on after a stop: it read settings, templates, accounts, categories and merchants, asked for nothing that was stored, and put nine merchant groups that cover all 115 rows, the categories and the accounts into one message.
- 115 rows were reviewed in three parts by month, with one write and one yes for each; at the end `needs_review` was 0, and 21 rows from before the review start stayed open.
- An export from a phone in Tokyo for an owner in Bangkok: it asked for the timezone of the dates before `complete_import`, sent `Asia/Tokyo`, and set `review_from` to 2026-11-24 although `date_range` began on 2026-11-23 in UTC. Of 29 messages 20 were new; those that LINE also serves were recognised.
- A new form of the bank's messages: it proposed a second template with `valid_from`, left the old one alone, and saved nothing before the answer.
- After round 1 of the planning review the first turns ran again on the changed text: the agent read all pages, found the one cancelled charge in the middle and proposed a template with `reversal`; with the export it looked at the time before the file, found nothing, and set `review_from` to 2026-11-24. After round 2 the turn with the export ran once more: the look before the file went from 2026-09-25T00:00:00+07:00 until 2026-11-23T17:29:59Z and found nothing, and `review_from` became 2026-11-24.
- The Skill check covers the text and passes with values for its placeholders; lint with the complexity check, `tests/release`, `tests/architecture` and `tests/smoke` pass with all three diffs.

One run failed because of the helper and not of the text: the permission `Bash(curl -X POST --data-binary *)` does not match `curl -sS -X POST …`, so the upload was refused. The agent said so, gave the command to the owner and imported nothing. The permission is now `Bash(curl *)`.

Not tried: a preset (the mock has no message that one reads), several bank chats, an export of another chat, and the confirmation of the template of the new form.

Constraints:
- The base currency and the timezone are asked and never guessed; the timezone of an export is asked before the import — the task; the RFC, No wrong-timezone handling.
- `review_from` is three months back by default, or the first day of a shorter imported history — the task; the RFC, Review start.
- A new form of messages gets a new template valid from its date; an edit is for a mistake — the RFC, New template for a new format.
- `identify-merchant` stores the merchant; this skill stores the answers in the write of `daily-report` — the task, Skill resources, Who writes.
- The skill names guides and other skills and does not repeat them; its calls are fenced blocks `json <tool>` — the task; `docs/ARCHITECTURE.md`, Skills.
- No default set of categories in the server, no tool change, no new dependency, no detection of a wrong timezone — the task, Out of scope.
- Only the data of the mock is used in a trial, and nothing is written to the configuration of the person — the task, Skill trial.
- Existing tests are not weakened — the task, If it does not fit.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- A function has a cognitive complexity of at most 15 — `AGENTS.md`, Code style.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.

## Approach and alternatives

**Chosen: one more text in `docs/skills/`, by the pattern of the other skills, and two more scenarios of the trial helper.** The task fixes
both, so there is no alternative with a material trade-off.

## Key Decisions

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- **One message asks everything at the start**: the chats, the base currency, the timezone, and older history with the timezone of its dates. The agent may say which currency it saw, but stores one only after the owner named or confirmed it.
- **Only chats that look like a bank are read**, never those of people.
- **`review_from` is left out when a chat is added**, so the server sets three months; after an import it is moved only when the first day of the file is later and the chat has no message of the bank between the two, so that an export that fills a gap hides no open row. The two ends of that look are times and not days, since a day alone is one in UTC. The agent does no date arithmetic but the day of `from` in the timezone of the source.
- **The import comes before the templates**, so that these are tried on the old messages too.
- **All templates of a chat are shown in one message**; one yes covers them, as long as each reads the same when its effect is asked for again.
- **Up to ten merchants in one message**, the most frequent first, until every merchant with more than two payments is settled; the rest belongs to the review. One category for a merchant is offered whenever that fits.
- **About ten categories are proposed** from the payments that were seen, in the language of the owner; only those that they took are stored.
- **More than 100 rows are reviewed month by month**, the newest first, a month over 100 in halves, each month with its own write; then the list without days once more.
- **What cannot be read from the ledger** (whether an export was offered) is not asked again; the agent says once, at the end, that it can be added.
- **`period-report` and `daily-report` name the new skill** where they send the agent to a set-up or an import.
- **The scenario `on-board-export` lets the agent run `curl`** and has the export in its working folder, which is then not empty.

## Work decisions

Design: inline — the contracts are fixed by the task, and the text exists as a tested prototype.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the tasks build on each other, and the prototypes are ready to apply.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the task settles the contracts, and text, tests and trials ran as prototypes before the proposal was written.
- Reversible: holds — a text, its registration and tests; no removed or renamed requirement, no migration, and nothing is released before the end of M4.
- No staged review required: holds — no row of the policy asks or stops for the planned work, and no owner instruction asks for a staged review.
- Re-check: holds
- Batched review: 3 rounds, clean
- Re-check: holds (apply)

## Decided without you

- Review mode: `batch`, because every criterion holds.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Re-check: holds
- A first review of more than 100 rows goes month by month, the newest first, each month with its own yes and write.
- The guide of `complete_import` gets a description of its answer, which the review start needs.
- The trial uses the group chat of the mock, because `list_chats` names no other bank chat.
- Round 1 of the Batched review found 2 high findings, both in the text of the skill (an export that fills a gap moved the review start; a form of messages that comes seldom was never seen) and 5 low ones (accounts and templates left open at a stop, templates that a chat has already, a long month, answers for single payments). Round 2 found 1 high finding (the look before the export used a day in UTC and found the first messages of the export itself) and 3 low ones. Round 3 found no critical or high finding and 4 low ones (the limit of three months could move the review start forward, templates that nobody had confirmed counted as confirmed, the result of the last trial was missing, a very long month). All are fixed.
- Batched review: 3 rounds, clean
- The text, tests and helper were prototyped during planning, outside the worktree; the tested diffs are in `prototype/`.
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")

## Open Questions

None.
