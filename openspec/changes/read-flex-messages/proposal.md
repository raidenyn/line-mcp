## Why

SCB Connect sends nearly every payment notice as a LINE flex message. The ledger and `sample_messages` read plain text only, so on
a real account 31 of 32 payments of two weeks were missed, without an error. A chat export holds the same notices as text, so the
owner can also get a payment from both sides, and it must count once.

## What Changes

- **Flex messages**
  - From: every message that is not plain text is left out.
  - To: a flex message with a short text (`ALT_TEXT`) is read as `[<short text>]`, plus a line `รายการ <value>` when its card names the merchant.
  - Reason: the payments are in these messages.
  - Impact: non-breaking; other content types stay out.
- **Payment in the export and in LINE**
  - From: both copies stay, because a flex message has no text to compare.
  - To: one transaction, from LINE's copy, in either order of import and fetch, also in a data root that already holds both.
  - Impact: non-breaking; nothing stored is deleted.
- **Preset `scb`** reads the merchant line, and a debit and a credit without the balance part.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `expense-ledger`: what the source port and a message sample read, how an imported notice is matched with LINE's copy, and what the `scb` preset reads.

## Impact

- `packages/bank-mcp`: a new `flex-message.ts`; `line-source-port.ts`, `sample-messages.ts`, `ledger/compare.ts`, the `scb` preset and the guides.
- Tests: the LINE mock can deliver a flex message.
- `docs/ARCHITECTURE.md`, `README.md`, `specs/LINE_Chrome_API_Specification.md`.
- A chat that already uses the `scb` preset gets the merchant only after the preset is applied again.
