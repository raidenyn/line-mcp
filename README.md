# LINE MCP Server

An [MCP (Model Context Protocol)](https://modelcontextprotocol.io) server that exposes your LINE messenger — and, optionally, template-driven parsing of bank notifications delivered over LINE — as tools to an AI assistant such as Claude Code.

It ships as a **modular pnpm-workspace monorepo** that builds into two runnable servers:

- **Composed server** (`@raidenyn/server`, the default) — all **eighteen** tools: five messenger tools plus thirteen bank/ledger tools.
- **Standalone messenger server** (`@raidenyn/line-mcp`) — the **five** messenger tools only, with no bank code, no bank data, and a smaller dependency and Docker footprint.

## Packages

Six workspace packages under `packages/*`, with a strict, one-directional dependency graph (enforced by `tests/architecture/import-boundaries.test.ts`):

| Package | Role | Depends on |
|---------|------|-----------|
| `@raidenyn/line-client` | LINE Chrome-extension API client: QR login, message fetch, image download, WASM HMAC signing (LTSM). No SQLite. | — (`happy-dom`, bundled) |
| `@raidenyn/line-client-sqlite` | SQLite-backed message cache + persistence-migration primitives, wrapping the client. | `line-client`, `better-sqlite3` |
| `@raidenyn/mcp-runtime` | Generic, product-agnostic MCP-over-HTTP scaffolding: Express host, per-request server/transport, token codec, one `AuthProvider`. Imports no product package. | `express`, MCP SDK (peer) |
| `@raidenyn/line-mcp` | Messenger product: the five messenger tools + guides, OAuth/LINE auth provider, import service, sync loop, and the **standalone** server. | `line-client`, `line-client-sqlite`, `mcp-runtime` |
| `@raidenyn/bank-mcp` | Bank product: the thirteen bank/ledger tools + guides, the agent skills under `line://skills`, owner-scoped ledger on `bank/bank.db`, template/preset stores, parser, FX. Imports no `line-mcp`; nothing under `src/ledger/` imports `line-client`. | `line-client`, `mcp-runtime`, `better-sqlite3` |
| `@raidenyn/server` | Composition root — the **only** package importing both product packages; wires them onto `mcp-runtime` and owns the data root, secret, and legacy-persistence migration. | all of the above + MCP SDK |

## Tools

**Messenger (both servers):**

| Tool | Description |
|------|-------------|
| `list_chats` | List recent LINE chats |
| `get_messages` | Fetch messages from a chat |
| `get_image` | Download and return an image from a message |
| `initiate_import` | Begin a LINE chat-export upload (returns an upload link) |
| `complete_import` | Finalize an uploaded export into the message cache |

**Bank / transactions (composed server only):**

| Tool | Description |
|------|-------------|
| `sample_messages` | Raw text messages, and bank notices sent as flex messages, with timestamps, each shortened to 500 characters; `since`/`until` select a historical range, returned in pages of at most 50 — use before writing regex templates |
| `manage_templates` | Save, update, delete, list regex templates + currency aliases; discover/apply built-in bank presets. A write is two calls: its effect, then the confirmation |
| `ledger_status` | Fetch new messages of every ledger source from LINE, store the bank transactions in them, and report the owner's settings, sources, last catch-up and transaction counts; before setup it answers the structured error `setup_required` |
| `ledger_health` | For a script or monitor: report from stored state alone how the catch-up of the LINE sources is doing (how many, how many never caught up, oldest and newest last success, failures by kind). Changes nothing and is marked read-only; `check_line_auth: true` also asks LINE once whether the sign-in is still accepted, without renewing it |
| `manage_accounts` | Add, get, list and update ledger sources (LINE chats), their accounts and the cards under an account, also accounts without LINE (cash, a bank that sends nothing to LINE); read and update the owner's base currency (set once) and timezone; ask LINE for a time range again |
| `manage_categories` | Add, list, rename and delete the owner's categories and tags, named by their names; the category `internal transfer` is built in |
| `manage_merchants` | Add, list, update and delete the owner's merchants: patterns for the merchant codes of bank messages and the categories they stand for. Every write is applied at once to all open transactions |
| `list_transactions` | List the ledger's stored transactions by period, source, account, card, merchant, category, tag, state, currency, direction, amount, change date and more, in pages, without marked duplicates unless asked for; a summary by category over everything the query matches, the change log and the bank message text only on request |
| `analyze_transactions` | Total the ledger's transactions by the same filter: income, outcome, net and count in the base currency, with up to two breakdowns by category, source, account, card, merchant, currency, tag, day, week, month, quarter or year, the share of each group, the figures of the period before, the average per day, and the filter that lists the rows behind it |
| `classify_transactions` | Store the owner's answers: the category of each transaction, `internal transfer` included, or a full refund. An answered transaction is `checked`, and only another answer changes its category or mark. One call also accepts the automatic categories of all pages the owner saw, and accepts or rejects any number of proposed corrections. It marks a transaction as a duplicate of another one, or unmarks it. Also puts tags on transactions or takes them off, by id or for everything a filter matches, and keeps the owner's own comment on a transaction |
| `add_transactions` | Add payments that no bank message reports, such as cash, to an account with or without LINE, when the owner says so; or add the missing entries of a saved statement; an entry that is not added by itself is added at your word, when you say that no payment in the ledger is it |
| `adjust_transactions` | Undo an added payment or hide an alert of the bank that was no payment (`hide`), or bring it back (`restore`), accept a bank message that changed after a decision (`accept_evidence`), correct a wrong amount, day or time, which the row keeps beside what its message said (`correct`), put a payment of no account under a card (`assign`), or take that and a date of a statement back (`revert`), pair a purchase with its full refund (`pair_refund`) and undo it (`unpair_refund`), or count a linked purchase from abroad at the amount the bank billed (`set_settlement`), where a payment whose message says only the base currency can take the original amount and currency of the bill (`adopt_original`), and undo that (`unset_settlement`), with a reason and the evidence; nothing is deleted |
| `reconcile_transactions` | Check a bank statement or card bill that the owner gives to the agent, save it, compare it with the ledger, link its entries to payments that are there (`link`, `unlink`), replace it with a corrected bill after your decisions (`stage`, `activate`, `discard`), or without them when a newer bill differs only in what foreign purchases were billed at (`activate` with `automatic: true`), confirm that two overlapping ones are two bills (`confirm_overlap`), read it again and delete it, so that it can be continued later. No payment is added or removed; a link can change the shown date and card of one, never an amount or currency: only a settlement changes the value, and only an original amount adopted with it changes the shown amount and currency. A payment whose amount differs from the bill can be put under investigation (`investigate`) and resolved with the outcome that you name (`resolve`); until then the pair is not linked, settled or added. A statement whose entries and payments are all resolved and whose sums are exact is closed (`close`) and opens again by itself when something it rests on changes; a payment of another bill is left to it (`defer`, taken back with `undefer`) |

> **Removed:** `get_transactions` and `summarize_transactions` are gone without an alias; use the expense ledger (`list_transactions`). Figures come from `analyze_transactions`. `manage_categories` keeps its name but has a new contract: categories belong to one LINE account and hold no regex. Categories saved with the old one stay in `bank/bank.db`, unread.

### Expense ledger

The composed server keeps a per-account expense ledger in `bank/bank.db`. Set it up before using any
ledger feature:

1. `ledger_status` — before setup it answers `setup_required` with an `action`.
2. `manage_accounts` (`action: add_source`) — pass the chat MID, an ISO 4217 `base_currency` and an
   IANA `owner_timezone`. The base currency is set once with the first source and can never change;
   the owner timezone changes only through `update_settings`.
3. `manage_templates` — save the templates (or a preset) of that chat, and confirm each write with the `confirm_token` of its effect. A message that no template reads is recorded
   without a transaction and read again when the chat's templates or aliases change, or when LINE later serves another
   text or time for it.
4. `ledger_status` — fetches the chat, stores one transaction per bank message, and lists the source with its effective
   timezone, `review_from` date, last catch-up and the number of open transactions and of those that need review.
5. `list_transactions` — returns the stored transactions, all or by a `filter`, in pages (`next_cursor`). It names
   possible duplicates, and `include_changes` shows how a row changed after the bank message or a template did.
   `include_summary` adds income, outcome, net and count by category over the whole filter, and names what was left out.
   `analyze_transactions` takes the same `filter` and answers how much: totals and up to two breakdowns, also over time, beside the period before and per day, without rows.
6. `manage_accounts` (`add_account`, `add_card`) — optional: name the accounts of a chat and the cards under them by the
   identifier their messages carry. Transactions stored before and after are then listed under them, and the filter
   takes `accounts` and `cards`.
7. `manage_categories` (`add_category`) — optional: keep your own categories beside the built-in `internal transfer`.
   The filter of `list_transactions` takes their names in `categories`, and `uncategorised` for transactions without one.
8. `manage_merchants` (`add_merchant`) — optional: let the ledger categorise by itself. A pattern such as `Grab*` is
   compared with the merchant code of each open and new transaction: a merchant with one category sets it (`auto`), one
   with several suggests them (`suggested`). A code that no merchant, or more than one, matches stays `unidentified`.
9. `classify_transactions` — store the owner's answer for each transaction: a category, `refunded: true` or both. It is
   then `checked` and off the review list, and no later message or template changes it: when its bank message later
   gives other facts, they are only proposed (`correction`) and it is on the review list again, until you accept or
   reject them with the same tool (`corrections`). Internal transfers, reversals and refunded transactions are left out
   of income and spending (`counts_in_totals: false`).
   When two rows are one payment, `duplicates` marks the copy: it is hidden (`marked_duplicate` in the filter shows it),
   counts in no figure, and can be unmarked.
   For the daily report, `list_transactions` gives an `ack_token` with each page of what needs review: sent in
   `acknowledge`, the tokens check every automatically categorised row the owner was shown, or refuse when one changed.
   The same tool puts tags of `manage_categories` (`add_tag`), such as a trip, on given transactions or on everything a
   filter matches. With `comments` it keeps what a payment was in your own words, up to 500 characters: each row of
   `list_transactions` returns its `comment`, and `has_comment` in the filter finds the rows that have one.
10. `manage_accounts` (`request_range`) — optional: fetch a range of days of a chat again, to close a gap in history.
    Transactions it adds need review whatever their date; stored ones keep their id. A long range answers `running`,
    and repeating the call takes the result.

#### Install the skill

The server also serves skills, texts that tell an agent how to do one job with you. `line://skills` lists them:

| Skill | What the agent does with it |
|---|---|
| `on-board-owner` | Sets the ledger up with you: the bank chats, the currency and timezone, older history from an export, the templates, merchants, accounts and the first review. |
| `daily-report` | Shows what is new, asks only about what is open, and stores your answers in one step. |
| `period-report` | Answers the weekly report and every question about a period, a category or a trip, without calculating a figure itself. |
| `identify-merchant` | Finds out by a web search what an unknown merchant code is, and asks you before it stores anything. |
| `record-payment` | Stores a payment that you report and no bank message does, such as cash, and undoes one on your word. |
| `save-statement` | Reviews a bank statement or card bill that you give it: checks and saves it, links what the ledger has, adds what it lacks, asks you about unclear amounts, refunds and other credits, and says what is left. A review can be continued later, and a wrong bill replaced. |

A small skill, `expense-ledger`, lets the agent find them by itself. The first time an agent without it uses the ledger, it offers to install it, and writes the file only after your yes. The server
keeps no record of the offer.

To install it by hand, or when your agent cannot write files:

```bash
mkdir -p ~/.claude/skills/expense-ledger
curl -fsSL https://raw.githubusercontent.com/raidenyn/line-mcp/main/packages/bank-mcp/docs/skills/expense-ledger.md \
  -o ~/.claude/skills/expense-ledger/SKILL.md
```

Claude Code and OpenCode both read `~/.claude/skills`; `~/.config/opencode/skills/expense-ledger/SKILL.md` is for OpenCode
alone. New sessions have the skill. It holds no rule of the ledger, so it stays valid when the server is updated; delete
the folder to remove it.

#### Amounts, writes and answers

Every transaction also gets a base amount in the base currency: its own amount, the amount the bank message
states in that currency, or a conversion at the rate of its date. Those rates come from `api.frankfurter.dev`,
which receives the date and the two currency codes and nothing else. A transaction for which there is no rate
stays without a base amount; the list counts these as `unvalued`, with their totals per currency, and values
them when a rate appears. A converted amount is an estimate, not what the bank charged.

A source without its own timezone follows the owner's, also after later changes. Writes accept an
`idempotency_key` (retry-safe for 24 hours) and an `expected_revision` (optimistic concurrency).
Every answer is structured: a result or `{ error: { code, message, action?, details? } }` with one of
the six contract codes. The ledger refreshes itself every hour, and `list_transactions` and
`analyze_transactions` say with `incomplete` when a source could not be caught up; chat exports imported while LINE is down are
ingested all the same. Sources, accounts and cards are owner-scoped: another account on the same data root never sees them.

#### Check the health without a model

`ledger_health` is the one ledger tool that never writes, so a client that runs only read-only tools without a model can call it, for example Hermes:

```bash
hermes connectors call mcp:line ledger_health
hermes connectors call mcp:line ledger_health --args '{"check_line_auth": true}'
```

The times are those of the last successful catch-ups, which the server runs every hour by default. They are no live check of LINE: compare `oldest_caught_up_at` with your own clock. Only the second command asks LINE, once, whether it accepts the sign-in now. The fields are described in [`ledger_health.md`](packages/bank-mcp/docs/guide/tools/ledger_health.md).

### Transaction workflow

Some LINE channels (e.g. UOB Thai, CardX Thailand, SCB Connect) deliver bank notifications as templated messages. The bank tools extract structured data from them without any hardcoded parsers; templates are saved per-chat on the server and auto-loaded.

1. `sample_messages` — inspect raw text; pass `since` to reach older messages if the bank changed format months ago.
2. `manage_accounts` (`action: add_source`) — add the chat as a ledger source, so that the effect of a template write shows what the template reads.
3. `manage_templates` (`action: upsert`, then repeat with the `confirm_token`) — save a named regex; required capture groups are `(?<original_amount>...)` and `(?<original_currency>...)`; add `(?<balance>...)` for the cross-check of converted amounts. Or `apply_preset` to bootstrap from a built-in bank preset. A change of templates or aliases makes the next refresh read the recorded messages of the chat again.
4. `list_transactions` — the ledger fetches the chat and returns the stored transactions.

Templates support `valid_from` / `valid_until` (ISO 8601 with timezone) so old messages use old templates and new ones use new templates when a bank changes format. A template with `reversal: true` reads the messages that report a cancelled charge: their transactions stay out of the totals, and the owner marks the cancelled charge itself as refunded.

> **Tip:** Use `\s+` instead of literal spaces — LINE bank messages frequently contain non-breaking spaces (U+00A0) that break literal-space matches.
> **Tip:** Pass `since` (e.g. `since: "2026-05-01"`) to `sample_messages` to look further back, and follow `next_cursor` for the rest; without it, it returns at most the latest 50 messages.

## How it works

The server runs over the [Streamable HTTP MCP transport](https://spec.modelcontextprotocol.io/specification/2025-03-26/basic/transports/#streamable-http) and implements OAuth 2.0, so Claude Code handles authentication natively. Every `POST /mcp` gets a freshly constructed MCP server and transport; the resolved principal is passed explicitly (no ambient `AsyncLocalStorage`).

**Auth flow (first use):** Claude Code detects a `401`, opens an authorization page, you pick a saved LINE account (if several exist) by profile name, scan the QR with that account, enter the PIN on first login or when LINE rejects an old certificate, and Claude Code receives tokens automatically and retries.

**⚠️ Breaking token cutover (one-time reauthorization):** MCP tokens are now finite-lived, **MID-only**, schema-checked claims (`version`/`kind`/`issuer`/`audience`/`scope`/`expiry`). They embed **no** LINE credential. The two historical embedded-credential token formats have no `version`/`kind` field and are rejected outright — never migrated. **Every previously issued token must be re-authorized once** after upgrading to this modular server. `data/secret` still signs tokens and, together with the `data/auth/<mid>.json` records, keeps refresh tokens valid across restarts.

**Message cache:** Every fetched message is stored in a local SQLite DB. Later calls read the cache first and fetch only messages newer than the latest cached entry, so history older than LINE's ~2-week API window stays accessible — `since` dates from months ago just work. The line-message cache is **owner-scoped**: the same chat/message IDs under two different MIDs stay isolated.

**Trusted-tenant bank data:** By explicit design (issue #75, Task 10), the bank **template store is shared across every principal** on a data root — unlike the owner-scoped message cache. Only trust principals that may share bank state on the same data root.

**Legacy persistence migration:** On first start against a pre-modular data root, the composed server performs a one-time migration of the old combined `cache/messages.db` into separate per-generation line and bank databases. Rows whose owning MID cannot be unambiguously determined are **quarantined** (never dropped or arbitrarily assigned) and can be recovered later. The migration is generation-based and pointer-committed: an interrupted restart (before or after the pointer is published) converges on a single authoritative generation. Saved categories keep their ids and order and stay in the bank database, unread, so that a rollback to an earlier release still finds them.

**Regex execution safety:** All bank template and preset regexes execute in a bounded worker pool rather than on the server event loop. Each match has a 100 ms budget by default. Set `BANK_REGEX_TIMEOUT_MS` to tune the budget; values are clamped to 10-1000 ms. Workers return only the capture groups transaction parsing consumes and cap reply size, so a pattern cannot stall the server by amplifying captures. `manage_templates` rejects a pattern with invalid syntax. A pattern that times out or returns too much fails a `sample_messages` call, so its results are never silently partial; the ledger instead records the message as failed and retries at most five such messages per source in each later refresh; until a retry succeeds, a new message has no transaction and a changed one keeps its old values, and `incomplete` reports neither.

### One process per data root

Never run two servers against the same data root on one host. The composed server owns bank data the standalone server knows nothing about, and the **standalone server refuses to start** if it finds a legacy pre-migration combined database with no committed pointer (run the composed server once first to migrate, then start the standalone server). Under Docker, give each server its own data volume.

## Usage

### Docker (recommended)

Both runtime targets are published to the **public** GitHub Container Registry as `ghcr.io/raidenyn/line-mcp-full` (composed, eighteen tools) and `ghcr.io/raidenyn/line-mcp` (standalone, five tools). Both packages are public **once the owner has completed the one-time visibility flip** described in [docs/RELEASING.md](docs/RELEASING.md#first-publication-the-one-way-visibility-flip); until then each package is created private by its first publication and an anonymous pull fails. After the flip, pulling needs no authentication and no access grant.

#### Pull the published images

After the visibility flip, the packages are anonymously readable, so there is no login step:

```bash
docker pull ghcr.io/raidenyn/line-mcp-full:latest   # composed — newest stable release
docker pull ghcr.io/raidenyn/line-mcp:latest        # standalone — newest stable release
```

`latest` exists only after the first **stable release** is published; the
visibility flip alone does not create it. Merging to `main` publishes nothing:
release images are built only by the `Release` workflow, which calls the reusable
`Publish Docker` workflow at the commit it planned, and each release's notes
carry the pull command, digest, and package page for both images.

A fresh installation pulled **before** the owner completes the flip fails with
an authorization error; wait for the flip rather than authenticating manually.

Run each image against **its own** data root:

```bash
# Composed server (eighteen tools) on host port 3000
docker run -d --name line-mcp-full \
  -p 3000:3000 \
  -v bank-mcp-data:/data \
  ghcr.io/raidenyn/line-mcp-full:latest
claude mcp add --transport http --scope user line http://localhost:3000/mcp

# Standalone messenger server (five tools) on host port 3100, its OWN data volume
docker run -d --name line-mcp \
  -p 3100:3000 \
  -v line-mcp-data:/data \
  ghcr.io/raidenyn/line-mcp:latest
```

**Never point both containers at the same data root** (see [One process per data root](#one-process-per-data-root)). The composed server owns bank data the standalone server knows nothing about, and the standalone server refuses to start against a legacy pre-migration combined database. `bank-mcp-data` belongs to the composed server only; `line-mcp-data` belongs to the standalone server only.

**The images are public, and that cannot be undone.** Both images bundle LINE Corporation's proprietary LTSM assets. On 2026-11-16 the owner permanently accepted that redistribution risk for public container images, so they are published to `ghcr.io` only — there is no Docker Hub or other public mirror. GHCR cannot revert visibility: a public package cannot be made private again, so the change is irreversible. Public npm distribution of `@raidenyn/line-client` remains **not approved**. Provenance and notices: [`packages/line-client/THIRD_PARTY_NOTICES.md`](packages/line-client/THIRD_PARTY_NOTICES.md), [`packages/line-client/assets/ltsm/provenance.json`](packages/line-client/assets/ltsm/provenance.json).

##### Image tags

| Tag | Meaning |
|-----|---------|
| `latest` | Newest stable release |
| `X.Y.Z` | One specific release |
| `X.Y` | Newest release in that minor line — moves only for the globally newest stable tag |
| `X` | Newest release in that major line — moves only for the globally newest stable tag, and never on `0.x` |
| `sha-<short>` | Per-commit reference |

`sha-<short>` names the commit an image was built from (not the default-branch head), but it is not byte-for-byte immutable: rebuilding the same commit produces a new digest. Pin a digest for an immutable deployment:

```bash
docker pull ghcr.io/raidenyn/line-mcp-full@sha256:<digest>
```

#### Build or run from a checkout

Two build targets share one multi-stage `Dockerfile`:

```bash
# Composed server (eighteen tools) — the docker-compose default
docker compose up -d line-mcp-full
claude mcp add --transport http --scope user line http://localhost:3000/mcp

# Standalone messenger server (five tools) — its OWN data volume
docker compose --profile min up -d line-mcp
# → listens on host port 3100
```

Or build the targets directly:

```bash
docker build --target server    -t line-mcp-full:latest      .
docker build --target line-mcp  -t line-mcp-standalone:latest .
```

Both images build once with Node 24, ship only their own compiled package closure plus production dependencies, run as a non-root `node` user with `/data` as a volume, and expose `GET ${BASE_PATH}/healthz`. To run behind a reverse proxy under a URL prefix, set `PUBLIC_URL` (the public origin, e.g. `https://mcp.example.com`), `BASE_PATH` (e.g. `/line-mcp`), and include the same prefix in the `claude mcp add` URL — see [Behind a reverse proxy](#behind-a-reverse-proxy). The composed (`server`) target also honors `BANK_REGEX_TIMEOUT_MS` (per-regex-operation timeout, clamped to 10-1000 ms, default 100); the standalone (`line-mcp`) target has no bank tools and ignores it.

### Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Local listen port (the server binds `0.0.0.0`). |
| `BASE_PATH` | empty | URL prefix every route mounts under (e.g. `/line-mcp`). Include it in the `claude mcp add` URL. |
| `DATA_DIR` | `./data` (`/data` in Docker) | Persistent data root: the signing secret, LINE credentials and SQLite caches. Use a separate root per server process. |
| `PUBLIC_URL` | unset → `http://localhost:PORT` | The origin users reach the server at, usually a TLS-terminating reverse proxy (e.g. `https://mcp.example.com`). **Origin only** — put any path in `BASE_PATH`. Setting it makes the OAuth issuer and every advertised endpoint public, so clients that were issued tokens under the old localhost issuer reauthorize once. `https` is expected; a non-loopback `http` origin is accepted with a stderr warning. |
| `OAUTH_ALLOWED_REDIRECT_URIS` | unset → loopback only | Comma-separated redirect allowlist. Entries must be `https:` URLs; an entry with no path (e.g. `https://client.example.com`) is an **origin** entry, an entry with a path is an **exact URL** entry. Wildcards, userinfo and fragments are rejected at startup. Loopback callbacks (`http(s)://localhost:*`, `http(s)://127.0.0.1:*`) are always allowed. **Warning:** an origin entry authorizes every URL on that origin — any page there that forwards the browser onward can capture an authorization code from a flow an attacker started. Prefer exact callback URLs; the login page shows the destination host. |
| `TRUST_PROXY` | off | Opt in to Express proxy trust so request-derived values (`req.protocol`, `req.host`, e.g. the import-upload fallback) honor `X-Forwarded-Proto`/`X-Forwarded-Host`. Accepts `true` (case-insensitive), a non-negative hop count, or a comma-separated list of `loopback`/`linklocal`/`uniquelocal`/IP/CIDR entries. It never changes the OAuth issuer, discovery metadata, token claims or the 401 challenge — those only follow `PUBLIC_URL`. Recommend a hop count (e.g. `1`) behind one proxy. |
| `LINE_API_BASE_URL` | unset | Tests/local development only: point the LINE client at a different gateway. Production leaves it unset. |
| `BANK_REGEX_TIMEOUT_MS` | `100` | Composed (`server`) target only: per-regex-operation timeout, clamped to 10-1000 ms. |
| `BANK_REFRESH_INTERVAL_MS` | `3600000` | Composed (`server`) target only: how often the ledger refreshes itself, held between one minute and one day. |
| `BANK_RECONCILIATION_WRITES` | `on` | Composed (`server`) target only: `off` refuses new writes for accounts without LINE, and adding and adjusting transactions, settlements included, and saving, linking, unlinking, replacing, closing or deleting statements, deferring payments and confirming overlaps; everything can still be read, and a staged bill can still be reviewed. Any other text stops the start. |

### Saved bank statements

The agent reads a statement file and sends the server only structured data: no file, no full card number and no credential. The saved entries stay in `bank/bank.db` until you delete the statement. Deleting overwrites them in `bank.db`, but backups and copies of the ledger made before still hold them.

The composed server accepts a request of up to 1 MB, so that a whole statement fits in one; a reverse proxy in front of it has to allow that size too.

### Turning off new writes

To stop new writes for accounts without LINE (cash, a bank that sends nothing to LINE), to stop adding and adjusting transactions on every account, and to stop saving, linking, replacing, closing and deleting bank statements and deferring payments, set `BANK_RECONCILIATION_WRITES=off` and restart the composed server. Everything stored can still be read, a staged bill can still be reviewed, and the ledger of the LINE chats goes on as before. Remove the variable and restart to turn the writes on again.

Prefer this to going back to an older version: an older version takes an account without LINE for a chat and reports an error for it, and it shows hidden payments again. A version before step 23 keeps a hidden alert hidden and cannot bring it back. To go back all the same, see the next section.

### The copy before an upgrade

When a new version changes the schema of an existing ledger, it first copies the file as `bank.db.before-step-<n>` beside it, in `persistence-generations/<id>/bank/` of the data root (`persistence-current.json` there names the `<id>`), where `<n>` is the first schema step that it runs (the version that compares statements adds step 16, the version that links their entries adds step 17, the version that adds their missing entries adds step 18, the version that replaces statements adds step 19, the version that settles purchases at the billed amount adds step 20, the version that adopts original amounts adds step 21, the version that accepts newer bills without a decision adds step 22, the version that hides alerts and accepts changed messages adds step 23, the version that corrects payments adds step 24, the version that investigates differing amounts adds step 25, and the version that closes statements adds step 26, so a ledger of the version before that one is copied as `bank.db.before-step-26`). A ledger that is new or already current gets no copy, and an earlier copy is never overwritten. The server does not start when it cannot write the copy, for example without free room for a second file of the size of `bank.db`. The copy holds the same private data as `bank.db`, so protect it the same way. Delete it when the new version has proved itself.

To go back to the older version:

1. Stop the server.
2. Keep `bank.db` under another name, and remove `bank.db-wal` and `bank.db-shm` when they exist.
3. Put the copy in its place as `bank.db`.
4. Start the older version.

Payments, answers and messages stored since the copy are not in it. The messages are read again from LINE, as far as LINE still has them; added payments and the owner's answers since then are lost, and so are accounts without LINE, saved statements with their links, refund pairs and hidden payments, when the copy is older than they are. A statement can be saved and compared again after the next upgrade.

Try it on a copy first: stop the server, copy the whole data root, do steps 2 and 3 in the copy, and start the older version with `DATA_DIR` set to it. Two servers must never use one data root. The copy holds your LINE sign-in too. Stop the trial before you start the real server again. If LINE renewed the sign-in during the trial, the new one is only in the copy, and the real server may ask you to sign in again. Delete the copy afterwards.

Without the copy an older version opens the new file but its totals can be wrong. A version that knows no refund pairs, v1.1.0 for example, counts both sides of a pair and shows added payments without their account. A version before step 19 that opens the file without the copy does not know informational entries or confirmed overlaps: it offers to add an informational entry as a purchase, and the overlap blocks again. A version before step 20 ignores the settlements and shows the values under them; turn the new writes off (`BANK_RECONCILIATION_WRITES=off`) before you start one, since its `unlink` and replacement do not take a settlement along. After the next upgrade the settlements are there again. A version before step 21 shows a payment that took the original amount of its bill with the amount of its message, at the billed value, and the database refuses its attempt to take that settlement back; the same rule applies, and after the next upgrade the adopted amount is there again. A version before step 22 shows the settlements that a newer bill made and not how its order was known, and a bill that it discards may need the owner once more. A version before step 23 keeps a hidden alert hidden and cannot bring it back, and asks again about a message that the owner accepted. A version before step 24 shows and counts what the messages and additions say; the corrections are there again when this version opens the file. A version before step 25 leaves the investigations as they are and does not stop a write because of them: it can link or settle a pair that is under investigation, so turn the new writes off (`BANK_RECONCILIATION_WRITES=off`) before you start one. A version before step 26 leaves closings and deferrals as they are: after a change of its own it still shows a statement as `reconciled`, until this version opens the file again, judges the closed statements and ends the deferrals that no longer hold.

### Behind a reverse proxy

Example: the container listens on `3000`, the public URL is `https://mcp.example.com`, and the MCP endpoint is `https://mcp.example.com/line-mcp/mcp`.

```bash
docker run -d --name line-mcp-full \
  -p 127.0.0.1:3000:3000 \
  -v line-mcp-data:/data \
  -e PUBLIC_URL=https://mcp.example.com \
  -e BASE_PATH=/line-mcp \
  -e OAUTH_ALLOWED_REDIRECT_URIS=https://client.example.com/oauth/callback \
  -e TRUST_PROXY=1 \
  ghcr.io/raidenyn/line-mcp-full:latest

claude mcp add --transport http line https://mcp.example.com/line-mcp/mcp
```

The proxy must **keep** the `BASE_PATH` prefix (no trailing slash on `proxy_pass`) and must forward the two discovery documents, which live at the origin root, outside `BASE_PATH`:

```nginx
server {
  listen 443 ssl;
  server_name mcp.example.com;

  location /line-mcp/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host $host;
  }

  # RFC 8414 authorization-server metadata (origin root, prefix preserved).
  location = /.well-known/oauth-authorization-server/line-mcp {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host $host;
  }

  # RFC 9728 protected-resource metadata (origin root, prefix preserved).
  location /.well-known/oauth-protected-resource/line-mcp/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host $host;
  }
}
```

OAuth does not read `Host` or `X-Forwarded-*`: the browser may load `/authorize` through the public host while the client redeems the code at `/token` server to server over a different host, and both work. The only request-derived URL is the import-upload fallback, which is unused as soon as `PUBLIC_URL` is set.

### Local development

**Prerequisites:** Node.js 24 and pnpm 12.18.0 (pinned by `packageManager`; install it with `npm install -g pnpm@12.18.0`)

```bash
pnpm install --frozen-lockfile   # install exactly pnpm-lock.yaml; builds better-sqlite3's native addon
pnpm run build               # tsc -b — composite build of all six packages
pnpm start                   # composed server on http://localhost:3000
node packages/line-mcp/dist/cli.js   # standalone messenger server
```

The composed server reads `BANK_REGEX_TIMEOUT_MS` (milliseconds) to tune the per-regex-operation budget for the bank tools; unset or non-numeric values use the 100 ms default, and the value is clamped to 10-1000 ms. The standalone messenger server has no bank tools and ignores this variable.

## Commands

```bash
pnpm run build      # tsc -b — composite build across all six packages
pnpm run clean      # tsc -b --clean
pnpm start          # run the composed server (packages/server/dist/cli.js)
pnpm run lint       # eslint .
pnpm run test:unit  # in-process unit / contract / migration + import-boundary tests (no LINE session, no Docker)
pnpm run test:smoke # strict local LINE mock + compiled composed and standalone CLIs, seeded and full OAuth paths (no credentials, no Docker)
pnpm run test:e2e   # live LINE e2e (requires .line-auth.json)
```

Extra deterministic gates (run explicitly; also wired into CI):

```bash
pnpm exec vitest run tests/artifacts/line-client-pack.test.ts   # packed line-client: offline install, WASM, no SQLite
pnpm exec vitest run tests/docker/docker-smoke.test.ts          # both Docker targets: healthz, real MCP tools/list, image layout
```

### Test suites

The repository ships four distinct test surfaces:

- **`test:unit`** — in-process unit, contract, and migration tests plus the package import-boundary guard. No LINE session, no Docker.
- **`test:smoke`** — strict local LINE mock plus the **compiled** composed (`packages/server/dist/cli.js`) and standalone (`packages/line-mcp/dist/cli.js`) CLIs, run as real child processes against a deterministic in-process mock gateway. Four scenarios: composed seeded credentials, standalone seeded credentials, composed full OAuth (PKCE → PIN → certificate reuse → MCP token issuance → MCP token refresh), and standalone full OAuth. The composed scenario lists all eighteen MCP tools and exercises the main ones; tests of their own cover others, such as `ledger_health`; the standalone scenario exercises all five messenger tools and asserts the bank surfaces are absent. Requires no `.line-auth.json`, no LINE credentials, and no Docker.
- **`test:e2e`** — manual live LINE account verification. Export a real session to `.line-auth.json`, then run; the suite launches the composed server, seeds a `TEST_TOKEN` bypass, and connects over the MCP HTTP transport. Excluded from the PR-blocking CI gate; run as a pre-release check.
- **Docker smoke** — runtime-image startup and the exact tool surface per container (composed = eighteen tools, standalone = five) over a real MCP `tools/list`. Run via `tests/docker/docker-smoke.test.ts`.

`LINE_API_BASE_URL` may be set in tests or local development to point the LINE client at a different gateway (the smoke suite sets it to the local mock). Production deployments leave it unset: the default gateway is LINE, and any configured override still receives real LINE authorization headers, so only point it at a trusted endpoint.

## CI

`.github/workflows/ci.yml` runs a commit-policy job and four parallel gate jobs on pull requests and pushes to `main`:

- **check** — `pnpm install --frozen-lockfile` → lint → `tsc -b` → unit/contract/migration tests → `openspec validate --all --strict` → import-boundary test → peer-dependency check (`scripts/check-peers.mjs`).
- **smoke** — `pnpm install --frozen-lockfile` → `pnpm run test:smoke`: builds the workspace once, then runs both compiled CLI targets against the strict local LINE mock. No credentials, no Docker.
- **pack-line-client** — real `npm pack` → clean offline install outside the checkout → JS load + real WASM HMAC → TS compile → asserts no `better-sqlite3`.
- **docker** — build both targets → smoke each container over a real MCP `tools/list` roundtrip → check each image's layout (no dangling links, no dev-only packages, no `bank-mcp`/`server` in the standalone image).

**Docker publication** is a separate workflow, `Publish Docker` (`.github/workflows/publish-docker.yml`). It never runs on a push, a merge, a tag, or a published Release. Release images are published only by the `Release` workflow (`.github/workflows/release.yml`), which calls it as a reusable workflow (`workflow_call`) at the commit it planned; each release's notes then carry the pull command, digest reference, and package page for both images. The only other entry point is the `publish-docker` label on a same-repository pull request: that PR head is published as `pr-<number>` plus `sha-<short>` and nothing else, the `ghcr-publish` deployment needs the owner's approval, and fork PRs are refused. It authenticates with the built-in `GITHUB_TOKEN` under `packages: write` — no personal access token — and never pushes anywhere but `ghcr.io`. The first-publication visibility flip and the rest of the operator steps are in [docs/RELEASING.md](docs/RELEASING.md).

The **live LINE e2e suite is intentionally excluded** from this PR-blocking gate; it needs real credentials and is a manual pre-release check.

## Package artifact & provenance policy

- **No public npm publish.** No package is published to the public npm registry (or any public index). CI and the artifact tests `npm pack`/install for verification only — never `npm publish`. A new public distribution form requires the provenance review described in issue #75, except public container images, which the owner accepted on 2026-11-16.
- **LTSM assets (`@raidenyn/line-client`).** `assets/ltsm/ltsm.wasm` and `ltsmSandbox.js` are proprietary artifacts copied as-is from the LINE Chrome extension (owned by LINE Corporation) — see `packages/line-client/THIRD_PARTY_NOTICES.md` and `assets/ltsm/provenance.json`. Approved distribution: this repository, public Docker images built from it, and internal tarballs. On 2026-11-16 the owner permanently accepted the redistribution risk for **public container images**; public npm publication remains **not approved**. `line-client` bundles `happy-dom` (via `bundledDependencies`) so a consumer needs no registry access, and it carries **no** `better-sqlite3`.

## Security notes

- `data/secret` — auto-created on first run; backs all token signatures. Back it up; deleting it invalidates every issued token.
- `data/auth/*.json` — live LINE credentials, written `0600` beneath a `0700` directory. Keep private and out of version control.
- `.line-auth.json` — live LINE credentials; keep out of version control (it is in `.gitignore`).
- The server binds `0.0.0.0` — use a firewall or reverse proxy if exposing beyond localhost. Behind a proxy, set `PUBLIC_URL` (and `BASE_PATH` if prefixed) so OAuth advertises the public issuer, restrict `OAUTH_ALLOWED_REDIRECT_URIS` to the exact callbacks your clients use (origin entries are broader than they look), and prefer an https public origin.
