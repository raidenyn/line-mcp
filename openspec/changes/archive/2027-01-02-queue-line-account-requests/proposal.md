## Why

Today a renewal of a LINE login that is still running can write the old login over a new one, because each request builds its own client and nothing orders them. The next task stores encryption keys with the login, and a late renewal would then erase the keys too. A request or a signing command that never gets an answer also blocks everything behind it without end. One session and one queue per account remove both faults, and later sending and the live stream use the same queue.

## What Changes

- All requests of one LINE account go through one session, which holds its only current login, and run one after the other in the order they came.
- **New login.**
  - From: the login page saves the login and then tells the server, while a renewal may still be running.
  - To: the last requests of the login and its installation wait in the account's queue; the authorization code exists only after the login is saved. When saving fails, the old login stays in use and the page reports the failure.
- **Renewal.**
  - From: clients of one account in one process share a renewal through two maps of the module, also across data roots.
  - To: a renewal is part of the turn that needs it, and the turns behind it use the new tokens. Clients built directly with the same login no longer share a renewal.
- A request can be marked as not to be repeated after a renewal demand. Nothing uses the mark yet.
- **Time limits.** 60 seconds for a request with its signing, 60 for an image with its body, 180 for a long poll of the login, 10 for a sandbox command, 30 for the sandbox's start.
- A signing sandbox that leaves a command without an answer, or does not start, fails every later request at once with a text that asks for a restart of the server.
- The sandbox loads the key of the login that signs, decided by the whole key material and not only by the account.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `line-session-refresh`: the queue, the installation of a login, the time limits and the sandbox are added; "One refresh per token", "Refresh demanded by LINE" and "Credentials change only after a valid refresh" change.
- `line-message-read`: overlapping reads no longer join a renewal, a time limit and a broken sandbox are `unavailable`, and the login behaviour follows `line-session-refresh`.

## Impact

- Code: `packages/line-client/src`, the client factories and the login of `packages/line-mcp` and `packages/server`, `biome.json` (one entry less), `docs/ARCHITECTURE.md`.
- Interfaces: `createLineClient` and `LineClient` get an optional addition. The factories take `resolveSession` in place of `resolveCredentials` and `onAuthRefreshed`; `LineAuthProvider.recordRefreshedAuth` is gone.
- Behaviour a user can notice: parallel tool calls of one account wait for each other; two accounts do not.
- Stored files, tool answers and dependencies: unchanged.

## Design constraints

Copied from issue #308:

- **RFC:** [LINE chats interpreted in Hermes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/line-hermes-interpreter/rfc-line-hermes-interpreter.md) · [Technical design](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/line-hermes-interpreter/technical-design.md) · **Milestone:** M1 Read
- **Task:** [line-hermes-interpreter/m1-read/3](https://github.com/raidenyn/line-mcp/issues/308)
- **Decisions this task implements:** [One server, one login](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/line-hermes-interpreter/rfc-line-hermes-interpreter.md#one-server-one-login) (its part on one login per account)
- **Contracts:** none of the RFC's; the account session above is a contract of this milestone, on which M2 and M3 build
- **Conditions:** none
- **Rule:** Keep the RFC's direction: its agreed decisions, this milestone's outcome and what each contract's consumers rely on. Everything else the RFC or this task shows is yours to extend or adjust where the code calls for it: do it, and say what and why in the change's design and in the pull request. If the direction itself turns out wrong, stop and propose a follow-up RFC.
