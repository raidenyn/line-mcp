# ledger_health

**When to use:** From a script or a monitor, to see whether the ledger still gets its messages. It changes nothing, for any input: it fetches no message, refreshes no source, stores nothing and renews no LINE token. It is marked `readOnlyHint: true`, so a client that runs only read-only tools without a model can call it. To work with the ledger call `ledger_status` instead: that one fetches first.

**Arguments:** `check_line_auth` (boolean, default `false`). Nothing else: the owner is always the one who is signed in.

**Result:** always these fields, and no name, id, message or amount:

```json
{
  "state": "configured",
  "line_sources": 3,
  "never_caught_up": 1,
  "oldest_caught_up_at": 1769400000000,
  "newest_caught_up_at": 1770000300000,
  "last_errors": { "line_session_expired": 0, "unavailable": 1 },
  "line_auth": null
}
```

- `state` is `unconfigured` before the first source, `no_line_sources` when there are only accounts without LINE, else `configured`. All three are successes.
- `line_sources` counts the chats of LINE that the ledger reads. Accounts without LINE count nowhere in this answer.
- `never_caught_up` counts the chats without any successful catch-up.
- `oldest_caught_up_at` and `newest_caught_up_at` are the earliest and the latest of the last successful catch-ups of the chats, in epoch milliseconds, `null` when there is none. One chat that is no longer read shows in the oldest, while the newest stays fresh.
- `last_errors` counts the chats whose latest catch-up failed: `line_session_expired` means that LINE refused the sign-in then or none was stored, `unavailable` that LINE could not be read or did not answer in time. They describe the latest attempt: after a new sign-in the old failure stays until the next catch-up, and a slow first fetch can show `unavailable` while it still runs. Call again later, or with `check_line_auth`, before you alarm the owner.
- `line_auth` is `null` unless `check_line_auth` is `true`.

## How fresh it is

Everything but `line_auth` is what earlier catch-ups stored. It is no live check of LINE: a recent time says that LINE answered then, not that it answers now. The server catches up by itself, every hour unless `BANK_REFRESH_INTERVAL_MS` says otherwise, and `ledger_status`, `list_transactions` and `analyze_transactions` do it too. So compare `oldest_caught_up_at` with your own clock, and allow for more than one interval before you call it stale.

## Check the sign-in

With `check_line_auth: true` the tool also asks LINE once, for at most 10 seconds, whether it accepts the stored sign-in:

| `line_auth` | Meaning |
| --- | --- |
| `alive` | LINE accepted it just now |
| `line_session_expired` | LINE refuses it, or none is stored: the owner must sign in to LINE again. The refusal can also come from a renewal at the same moment, so check once more before you alarm the owner |
| `renewal_due` | LINE wants the token renewed first, which this tool never does. It does not say whether the sign-in is alive. The next catch-up renews it, and a failure of that shows in `last_errors` |
| `unavailable` | LINE gave no usable answer |

## From the command line, without a model

```text
hermes connectors call mcp:line ledger_health
hermes connectors call mcp:line ledger_health --args '{"check_line_auth": true}'
```

**Errors:** `invalid_argument` for any other argument or a `check_line_auth` that is not a boolean, `internal_error` for an unexpected failure. There is no `setup_required`: see `state`.
