## Why

`packages/line-client/src/client.ts` has 1,161 lines and holds login, tokens, requests, chats, history and images. The next tasks of the milestone (one session and queue per account, the keys) and later sending and the live stream all change this file. Splitting it first makes each of them a change of its own part. Three of its functions also exceed the complexity limit of 15 and are frozen in `biome.json`.

## What Changes

- `client.ts` is divided into `types.ts`, `errors.ts`, `transport.ts`, `session.ts`, `login.ts`, `contacts.ts`, `history.ts`, `media.ts` and a `client.ts` that holds only the `LineClient` class and passes each call on.
- `walkHistory`, `classifyLineReadError` and `request` are split to a score of 15 or less.
- `client.test.ts` is divided the same way: the same 202 cases with the same names and assertions. Shared helpers move to `tests/support/line-client-fixtures.ts`.
- `biome.json` loses the entries of `client.ts` and `client.test.ts`. `docs/ARCHITECTURE.md` describes the new files.
- No behaviour, log text, error text, exported name, signature or dependency changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs: true`. `line-message-read` and `line-session-refresh` describe the behaviour that must stay.

## Impact

- Code: `packages/line-client/src`, `biome.json`, `docs/ARCHITECTURE.md`, `tests/support/line-client-fixtures.ts`.
- Not touched: `signer.ts`, the packages that use the client, the smoke tests.
- Release: none. The commits are `refactor`, `test` and `docs`.

## Design constraints

Copied from issue #307:

- **RFC:** [LINE chats interpreted in Hermes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/line-hermes-interpreter/rfc-line-hermes-interpreter.md) · [Technical design](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/line-hermes-interpreter/technical-design.md) · **Milestone:** M1 Read
- **Task:** [line-hermes-interpreter/m1-read/2](https://github.com/raidenyn/line-mcp/issues/307)
- **Decisions this task implements:** none of the RFC's decisions; the split was agreed with the technical design
- **Contracts:** none
- **Conditions:** none
- **Rule:** Keep the RFC's direction: its agreed decisions, this milestone's outcome and what each contract's consumers rely on. Everything else the RFC or this task shows is yours to extend or adjust where the code calls for it: do it, and say what and why in the change's design and in the pull request. If the direction itself turns out wrong, stop and propose a follow-up RFC.
