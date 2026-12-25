## Context

The decisions are in `brainstorm.md`. The source port and `sample_messages` each filter `contentType` 0; the ledger compares by
minute and text.

## Goals / Non-Goals

**Goals:** read notices sent as flex messages, once each, from what the cache already holds.

**Non-Goals:** other content types; `get_messages`; a change to the cache, to a stored schema or to the rule for plain text.

## Decisions

- `packages/bank-mcp/src/flex-message.ts` holds everything about the form, without an import of `@raidenyn/line-client`, because `ledger/compare.ts` uses it:
  - `readableMessages(messages)`: plain text as it is, flex messages with the derived text, all others left out, and one imported copy left out per card.
  - `exportedText(text)`: the text without the merchant line that follows a notice in square brackets.
- `toSourceMessages` and `filterSampleMessages` start from `readableMessages`. The sample applies `until` after it.
- `compareMessages` keys by minute and `exportedText(text)`; its rules do not change.
- A card that cannot be parsed, or is nested too deep to walk, gives the short text without a merchant.

## Risks / Trade-offs

- [Two exactly equal notices of one minute, already in the ledger from an export, are kept beside the cards] → they are flagged as possible duplicates, as the RFC says, and the owner marks them; a balance in the notice makes the texts differ.
- [After a rollback the previous release reads the imported copies again and adds them as new transactions] → it opens the data root; the constraint asks for no more. The pull request says so.
- [Each refresh parses the cards of the whole chat] → a card has a few kilobytes and a chat some hundreds of them.
