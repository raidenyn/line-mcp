# Handoff — read-flex-messages

## Change

- Change id: `read-flex-messages`, issue https://github.com/raidenyn/line-mcp/issues/243

## State

- Current task: `none — all tasks complete`
- Branch: `fix/243-read-flex-messages`; tasks 5 of 5

## Remaining

- The pull request is tried on the owner's real chat; the owner decides on the merge. Do not merge it before.

## Risks

- Equal notices without a balance in one minute, ingested from an export before LINE serves the cards, are kept and flagged, not merged. Merging them needs the owner's word, because the RFC rule Duplicate-after-restore says otherwise.
- After a rollback the previous release reads the imported copies again as new transactions.
