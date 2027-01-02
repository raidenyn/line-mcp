# Technical design: LINE chats interpreted in Hermes

Companion of the [RFC](rfc-line-hermes-interpreter.md). The RFC holds the decisions and the contracts; this file says
where the code goes, how it works inside and how it is checked. Where the two differ, the RFC wins. Names of files,
tools and fields are working names; each change settles its own.

Agreed with the owner on 2027-01-02: the split of `client.ts` behind the same public interface, the independent
`chat-interpreter`, one server process, `uv` in `./verify`, a plugin written anew, contract tests only for Hermes in CI,
and one queue per LINE account.

## Components

```mermaid
---
title: "Where the new code goes, and the imports it adds or relies on"
---
flowchart TD
  plugin["integrations/hermes/chat_interpreter<br/>Python plugin"]:::new
  interp["packages/chat-interpreter-mcp"]:::new
  server["packages/server"]:::changed
  linemcp["packages/line-mcp"]:::changed
  sqlite["packages/line-client-sqlite"]:::changed
  client["packages/line-client"]:::changed
  runtime["packages/mcp-runtime"]
  plugin -- "MCP tools only" --> interp
  server -- "starts it, gives it the LINE adapter" --> interp
  server --> linemcp
  server --> client
  server --> sqlite
  server --> runtime
  interp --> runtime
  linemcp --> runtime
  linemcp --> sqlite
  sqlite --> client
  linemcp --> client
  classDef new fill:#c8f7c5,stroke:#2e7d32
  classDef changed fill:#fff3bf,stroke:#b58900
```

Legend: green new, yellow changed. Left out: `bank-mcp`, which does not change.

| Part | Change | Milestone |
|---|---|---|
| `line-client` | split into files; keeps the encryption keys of a login; decrypts; sends; follows the live stream | M1, M2, M3 |
| `line-client-sqlite` | messages keep their encrypted parts inside `raw_json`; a new table for messages of the live stream | M1, M3 |
| `line-mcp` | the login file holds the keys; `get_messages` shows decrypted text; new tool `send_message` | M1, M2 |
| `chat-interpreter-mcp` | new: the `Messenger` interface, `bridge.db`, the feed, five tools | M3, M4 |
| `server` | new: the LINE adapter of `Messenger`; starts and stops the module | M3, M4 |
| plugin `chat-interpreter` | new | M3, M4 |

`tests/architecture/import-boundaries.test.ts` gets the new package: `chat-interpreter-mcp` may import `mcp-runtime`
only, and no package but `server` may import it. `docs/ARCHITECTURE.md`, the tool counts and the `Dockerfile` follow in
the same PRs. The standalone `line-mcp` server gets decryption, not `send_message` and not the interpreter.

## Splitting `client.ts`

`packages/line-client/src/client.ts` has 1,161 lines (`main` of 2027-01-02) and holds login, tokens, requests, chats,
history and images.

| File | Holds |
|---|---|
| `types.ts` | `AuthData`, `Chat`, `Message`, results of the typed read |
| `errors.ts` | error classes, `classifyLineReadError`, the status rules |
| `transport.ts` | signing, headers, one request, reading LINE's answer |
| `session.ts` | the login state, token renewal, the repeat after a renewal; later the queue per account |
| `login.ts` | QR code, certificate, PIN, the first tokens |
| `contacts.ts` | the chat list, names |
| `history.ts` | recent messages, the walk back, the typed read |
| `media.ts` | images |
| `client.ts` | the `LineClient` class, which passes each call on |

Rules for the split:

- It comes before any new behaviour, in one or two PRs that change none.
- Everything `index.ts` exports keeps its name and signature, `LineClient` and its constructor included;
  `oauth-router.ts` builds the class directly. No code that uses the package changes; `biome.json` and
  `docs/ARCHITECTURE.md` do.
- All 202 test cases of the client stay, with their assertions. Those that reach private members (`authenticateForRead`,
  `auth`, `rangePageSize`) move with the code. `client.test.ts` is split the same way, and its own exception in
  `biome.json` (25) goes down or away with it. The smoke tests stay as they are.
- The renewal lock and the last renewal stay shared by all clients of the process until the queue below replaces them.
- New files have no exception in `biome.json`, so `walkHistory` (24), `classifyLineReadError` (18) and `request` (17)
  are split to 15 or less. The entry for `client.ts` is removed.
- New features come as new files and new interfaces beside `LineApiClient` and `LineReadClient`, which existing fakes
  implement: `e2ee/` (M1), `send.ts` (M2), `stream.ts` (M3).

## LINE side

**Keys.** The login creates its key pair inside the vendored sandbox instead of with Node, unwraps the key chain LINE
returns, and exports the keys. `AuthData` gets an optional list of key id and exported key. The login file stores it,
and every place that copies `AuthData` field by field must copy it too (`authDataFromStoredRecord`, the login, the token
renewal), or a renewal would erase the keys. A file without the list loads as today; its account reads as "no keys".

**One queue per account** (proposed by the owner, 2027-01-02). Today each request gets a client with its own copy of the
login, clients join a running renewal by account alone, and `recordRefreshedAuth` overwrites whatever is there. So a
renewal that ends after a new QR login puts the old login back; LINE ends the old session at a new sign-in (#245), so
the account must log in again. Instead, the process has one session object per LINE account. It holds the only current
login and a queue, and every client of the account works through it.

- **A turn is one HTTP request** with its signing, never a whole operation, so a long walk through the history lets a
  send in between two pages. Turns run in the order they came. A caller that gives up while waiting leaves the queue.
- **The login is read when the turn starts**, not when the request was made.
- **A renewal is part of the turn that needs it:** renew, put the new tokens in the session, save them, then send the
  request. Reads repeat once after a renewal demand, in the same turn; sends do not. Code inside a turn never waits for
  another turn of the same queue.
- **A new login stays private until it is saved.** The QR code, certificate and PIN steps have no account yet and run
  outside the queue. Once LINE has named the account, the remaining requests of the login (the identity keys, the
  profile name) are turns of that account's queue, but sign with the new login's own tokens, which no other request
  sees, and never renew. Then one last turn saves the login to disk and puts it in the session, in that order. This
  replaces today's two writes (`saveAtomic`, then `recordRefreshedAuth`). The turn waits for a running renewal, and
  everything after it uses the new login. The authorization code is given out after it, as today after the save.
- **If saving a renewal fails**, the session keeps the new tokens in memory, as today. If saving a login fails, the old
  one stays and the login is reported as failed, as today.
- **Every request has a time limit**, signing included. Most have none today, and a stuck one would block the account.
  When the limit is reached, the turn is over for good: the request is aborted, and whatever of it still finishes later
  may not submit, repeat, change the session or write to disk; each of these steps first checks that its turn still
  runs. A write of the login that has begun is finished before the turn ends. A send that had not been submitted is
  "refused", any other is "unknown". A renewal cut off this way counts as failed; if LINE had already renewed, the next
  one fails and a new QR login is needed, as today when that answer is lost.
- **The sandbox** has one queue for all accounts and no time limit, so one missing answer would stop them all. A command
  without an answer marks the sandbox as broken: this command and all later ones fail at once and say that the server
  must be restarted. It does not go on with the next command, which could get the late answer. The two waits while it
  starts (`loaded`, `init`) follow the same rule, and a failed start puts the global `fetch` back.
- **Outside the queue:** the live stream, which never ends. Only reading the login for it takes a turn, and after a new
  login it is opened again, also when that login came while it was being opened. Image downloads without a login.
- **Telling others about a new login** happens after its turn, never inside it: the interpreter answers by reading
  messages, which needs turns.

`createLineClient` and `LineClient` keep their signatures. A client built directly has a session of its own; the
request-client factory of `line-mcp`, which the tools, the sync and the ledger use, gives all clients of an account the
same one. The static locks (`refreshLocks`, `lastRenewals`) go away, so clients built directly no longer share a
renewal; the package's documentation says so. This is a PR of its own in M1, after the split and before the keys are
stored. The tests that share a renewal between separate clients are written anew for the queue; the other test cases
stay. New tests: a login during a renewal, a login while requests wait, a request that hangs, a signature and a renewal
that finish after their time limit and after a newer login, a sandbox that does not answer or does not start, a login
through `oauth-router.ts`, which builds its client directly and must still join the account's queue, a limit reached
while the login is being written, a send between two pages of a walk, a renewal demand with others waiting, two accounts
that do not wait for each other.

The queue orders requests and logins of one account. It does not order the interpreter's own data; for that the module
has its turns per chat ([below](#the-module-chat-interpreter-mcp)). A turn of a chat may wait for the queue, never the
other way round.

**Sandbox.** All commands go through the one queue in `signer.ts`, which also picks the account. To check in the first
encryption task: whether a loaded key stays usable after the sandbox switched to another account or to a new login of the
same one; the choice compares the key material, not only the account id. If not, keys are
loaded again after a switch, inside the same queue step.

**Decryption** happens when a message is read, never before the cache. A failure is a value, "unreadable" with a reason,
not an exception, so one message does not stop the rest. Bank MCP reads the same cache and sees plain messages as
before.

**Old cached messages.** A text message with neither text nor encrypted parts was cached before M1 and is fetched again
when read. The cache asks LINE only for messages newer than its newest, so this needs its own request.

**Messages from the live stream** go into a table of their own beside `messages`, never into `messages`. That table's
newest message tells ordinary reads where to continue, so a live message written there would hide everything missed
before it. Ordinary reads and Bank MCP therefore work as today. The rows of a chat are deleted when it is closed. Tests:
a live message on a stale cache, and one after a lost connection, each followed by an ordinary read that misses nothing.

**Send.** Encrypts, submits once, and returns accepted with the message id, refused with a reason, or unknown:

- accepted only with a message id;
- refused when LINE answered with an error of its own, or nothing was submitted;
- unknown for everything else: no answer, a lost connection, a gateway error, an answer that cannot be read.

A token close to its end is renewed before the submission. Today's request path also repeats a call when LINE demands a
renewal; sends switch that off: the token is renewed for the next call, and this one reports "refused". No send is
submitted twice by any layer, `fetch` included: it repeats a POST by itself after a redirect (307, 308) and after the
answer 421. So the submission follows no redirect and passes its body as a stream, which `fetch` cannot repeat; both
answers are reported as "unknown". Run on Node 24 and 26 with a local server: a text body gave two POSTs on 421, a
stream one, and neither repeated on other errors or a dropped connection. The submission has a time limit. Submitting
the same encrypted bytes again was safe in a test ([Spike
G](rfc-line-hermes-interpreter.md#spike-g-line-the-remaining-questions)), encrypting again is not; a later retry has to
keep the bytes, and nothing keeps them now. Tests: a renewal before, a demand during, a lost answer, and the answers
307, 308 and 421 from a real local server, each with exactly one POST.

**Live stream.** One connection per account, open only while the account has an open chat. It reconnects with growing
pauses and goes on from the last position. The position is LINE's revision number, and LINE tells the present one on
request (`getLastOpRevision`, used in the spikes). When LINE asks for a full sync instead, the adapter reports a gap.

## The module `chat-interpreter-mcp`

```ts
interface Messenger {
  readonly id: string;                                   // "line"
  readonly label: string;                                // "LINE", for texts shown to the owner
  getChat(account: string, chatId: string): Promise<ChatInfo>;
  readMessages(account: string, chatId: string, ids: string[]): Promise<ChatMessage[]>;  // kept ones
  currentPosition(account: string): Promise<number>;     // grows with every event of the account, never goes back
  follow(account: string, after: number, onEvent: (e: MessengerEvent) => Promise<void>,
         signal: AbortSignal): Promise<void>;
  forget(account: string, chatId: string): Promise<void>; // drop everything kept for the chat; may be called again
  send(account: string, chatId: string, text: string, sendId: string): Promise<SendResult>; // from M4
}
type ChatMessage = { id: string; sentAt: number; author: 'contact' | 'owner'; authorName: string; content:
    | { kind: 'text'; text: string } | { kind: 'other'; label: string }
    | { kind: 'unreadable'; reason: 'login_required' | 'failed' } };
type MessengerEvent =
  | { kind: 'message'; chatId: string; messageId: string; position: number;
      keep(): Promise<void> }                            // store it for readMessages(); may be called again
  | { kind: 'gap'; position: number }
  | { kind: 'login_renewed' };                           // messages that were unreadable may be readable now
type SendResult =
  | { status: 'accepted'; messageId: string } | { status: 'refused'; reason: string } | { status: 'unknown' };
```

| Tool | Does | Milestone |
|---|---|---|
| `start_interpreting` | opens a chat with both languages and the notes; answers with the id of this opening | M3 |
| `stop_interpreting` | closes the opening it names | M3 |
| `list_interpreted_chats` | lists the open chats with their opening ids | M3 |
| `wait_for_chat_messages` | returns what is new after a position, or waits up to 25 seconds for it | M3 |
| `send_chat_message` | sends a text to the opening it names; refuses a closed one | M4 |

- **`bridge.db`** is a file of its own in the data root, like `bank.db`. It holds the openings, the feed entries and the
  position in the live stream, each with messenger and account. It holds ids, never message text.
- **An opening.** Each time a chat is opened it gets a new opening id. Every send and every stop names it, and the
  server checks it against the account of the sign-in, so a late send or stop of an archived session cannot touch the
  chat opened again after it. Opening a chat that is open returns the existing opening.
- **One thing at a time per chat.** Opening, closing, taking in a message and sending wait for each other, per
  messenger, account and chat. A send holds its turn from the check of its opening to LINE's answer or its time limit.
  So a closing waits for a send that has begun, and no send is submitted for a closed opening.
- **A send arrives once.** `send_chat_message` needs a send id. The module reserves it before the submission, unique per
  messenger, account, opening and id, and stores the result after it. A call with a reserved id submits nothing and gets
  the stored result, or "unknown". The plugin makes the id before the call, so a client that repeats a call by itself
  after a lost answer causes no second message.
- **Where an opening starts.** The module asks the messenger for the present position. In one transaction it then stores
  the opening with its start, the later of that position and the one its stream has reached; if no other chat of the
  account was open, the stream's own position moves there too. A message at or before the start never enters the feed,
  so messages of a closed time are not replayed.
- **From stream to feed.** For a message of an open chat, after its start, the module calls `keep()` and then writes the
  feed entry and the new position in one transaction. A crash in between repeats a message and loses none; an event that
  comes again adds no second entry. For any other message only the position moves, and nothing is kept.
- **Messages that could not be read.** The module counts the logins of an account; `login_renewed` raises the count. An
  entry read as unreadable is marked with the count from before the read. The transaction that sets the mark compares
  the counts; if a login came meanwhile, it sets none and the message is read again before the answer goes out. The
  adapter sends `login_renewed` once its reads use the new login. After the count rises, and once at every start, the
  marked messages of open chats are read again, in order. One that can be read now loses its mark and gets a second
  entry, in one transaction, and only if its opening is still open and the mark still there. If that entry is unreadable
  again when it is delivered, it is marked like any other.
- **Waiting.** The answer carries the new entries with their text, read at that moment, the next position in the feed,
  and the open chats. So the plugin learns of a chat the main assistant opened without a second channel. Feed positions
  are counted up per account and never used again; one the module never gave out is answered with a gap, and the
  position of a deleted entry is not one of those. Ending a wait when its client disconnects is new work with its own
  test; until then the 25 seconds bound it.
- **Closing**, in its turn, marks the opening as closed and deletes its entries in one transaction, then calls
  `forget()`, then deletes the opening. The chat can be opened again only after that. At a start the module finishes
  every closing that stopped halfway.

**Another messenger** needs an adapter in the composition, its own login, and its own read tools. If it has no growing
number for its events, its adapter keeps one of its own beside the messenger's position, in the order of the events. The
module, its tools and the plugin stay as they are. What proves it: one test suite for `Messenger`, run against an
in-memory fake and the LINE adapter, and the module's own tests, which use the fake only.

## The Hermes plugin `chat-interpreter`

Folder `integrations/hermes/chat_interpreter/`, installed by copying it to the plugins folder of the Hermes home;
platform name `chat-interpreter`. Python 3.14, the version Hermes 1.1.2 runs; standard library and Hermes only.

| Module | Holds |
|---|---|
| `conversation.py` | what a text means: new text, yes, always, no, correction, repeat, expired; no input or output |
| `translator.py` | the fixed instructions, translation, note, back-translation, the 25 seconds shared by one hook run |
| `feed.py` | the waiting loop, repeats, gaps, the one hint for a login |
| `store.py` | SQLite in the Hermes home: sessions, chat record, drafts, sends, allowances, position |
| `interpreter_api.py` | the five tools, called through `ctx.call_mcp` with Hermes' own sign-in |
| `hermes_api.py` | every import of Hermes, public or internal, and the check that they exist |

- Hermes' hooks are synchronous and run in a worker thread; the waiting loop is a task on Hermes' own loop. Both reach
  the state through `store.py`, one chat at a time.
- The PoC uses about a dozen internal parts of Hermes. `hermes_api.py` names each with its purpose. If one is missing at
  the start, the plugin stops and says so.
- Everything in the store belongs to one messenger, account and opening. Work for a closed opening is dropped.
- **Receiving.** One transaction stores the entries of an answer as "to be shown" and moves the position; only then are
  they translated and shown, in order, and marked as shown. So a crash loses none. What counts is what an entry brought,
  per opening and message: once a text is stored, shown or not yet, every later entry is a repeat; after a notice that
  it cannot be read, another notice is a repeat and a text is not. Each message goes to Hermes under a stable id. A
  crash between showing and marking may show one message twice; the chat record holds it once.
- **Answering.** A draft has a number that changes with every correction. When the owner's answer is accepted, one
  transaction checks the opening, the draft's number and the id of the owner's message, uses up the draft and that
  message, stores the allowance if it was "always", and stores the send as "submitting". The submission comes after it.
  So a second "yes", or one after a crash, finds no draft. In an allowed chat a finished translation takes the same
  step.
- **Slow work.** A translation or correction is stored only if the opening and the draft's number are still the ones it
  started with.
- A send still marked "submitting" after a start is reported as "unknown" and never brings its draft back.
- The name of the MCP server is a setting. Texts shown to the owner take the messenger's label from the server, so the
  plugin contains no "LINE".

**Written anew.** The PoC is one file of 2,916 lines with a function of 280 lines and no tests. Each plugin task says,
for the session that does it without this context:

1. write the code new; the PoC is a reference for behaviour, and no code is copied from it;
2. where the copy of the PoC lies on the development machine, made and checked for secrets before the first such task;
3. which behaviours of the [spikes](rfc-line-hermes-interpreter.md#final-spikes) it covers, each with the name of its
   test.

Among them, because they stand only in the RFC's log and appendix: a correction typed right after the question; two
texts typed in a row; the owner writes as a man in Thai; the layout after a send, the sent text first and its
back-translation below; a contact's text with the original first; the opening line that makes the web app list a
session; archiving during a question, a translation and a correction; Hermes' automatic archiving being off; a contact
who writes "yes" or `/approve`.

## Checks

| | TypeScript | Python |
|---|---|---|
| Lint | ESLint, as today | Ruff |
| Types | `tsc`, strict | Pyright, strict |
| Cognitive complexity per function | 15, Biome | 15, complexipy |
| Tests | Vitest | pytest |

- No new exception to 15, and no existing limit goes up.
- `uv` runs the Python tools from a lock file with exact versions. `./verify` runs them when Python files changed,
  `./verify task-end` always, within the 60 seconds `./verify` has; CI gets a step of its own. Without `uv`, `./verify`
  fails and says how to install it. The change touches `.agents/harness.json`, `scripts/verify-changed.mjs`, CI and
  `tests/release/verify-entrypoint.test.ts`.
- No unit test waits for real time; the races and time limits use fake timers or work that is released by hand. Tests that
  need a real server, such as the one for the answer 421, belong to the smoke tests.
- No coverage percentage, as today. Every rule of `conversation.py` has a case of its own.

| Level | What it proves | Where |
|---|---|---|
| Encryption | the real sandbox encrypts and decrypts, offline, with keys made for the test | `line-client` |
| LINE mock | keys, encrypted messages, sends and lost answers, a live stream that breaks, a login during a renewal | `tests/support/mock-line-server`, smoke |
| `Messenger` suite | the fake and the LINE adapter behave the same, positions, gaps and a renewed login included | `chat-interpreter-mcp`, `server` |
| Order of events | the races named here: a login during a read, two logins before a delivery, closing and opening during a send and during `forget()`, a crash between each two steps | `chat-interpreter-mcp`, pytest |
| Contract, plugin and server | both sides accept the same example answers, kept in one folder | Vitest and pytest |
| Contract, plugin and Hermes | every part of Hermes in `hermes_api.py` exists in the pinned version with the expected signature; no gateway, no model | pytest, CI |
| Behaviour of the PoC | each proven behaviour is an ordinary plugin test, with a fake Hermes and a fake server | pytest |
| By hand, per milestone | the profile `spike-df` against a server of its own, with the LINE test account and its own data root | not in CI |

The owner keeps `spike-df`, the LINE test login and the test group for this.

## To check first

| Question | When | If it fails |
|---|---|---|
| Does `wait_for_chat_messages` work through `ctx.call_mcp` with the HTTP sign-in? Both halves ran, not together | first task of M3 | the plugin holds its own MCP client |
| Does `ctx.call_mcp` repeat a call by itself when the answer is lost? | first task of M4 | the send id already stops a second message; the plugin reports "unknown" |
| Can the Hermes package be installed in CI from its source, pinned to one commit? | the plugin's first task | the signatures are kept as a file, renewed by hand from the installed Hermes; CI then notices changes of the plugin only, not of Hermes |
| Can the sandbox make key pairs for the encryption tests offline? | first encryption task of M1 | a recorded pair of test keys |
| Do loaded keys survive a switch of account? | same task | they are loaded again after a switch |
