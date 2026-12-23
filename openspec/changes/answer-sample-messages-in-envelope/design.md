## Context

`packages/bank-mcp/src/tools/sample-messages.ts` builds text by hand and catches every error into one sentence. The other four
bank tools run in `runTool` (`tools/envelope.ts`), check arguments in the handler, page with `ledger/cursor.ts` and shorten
text with `truncateRawText`. Decisions and their reasons are in `brainstorm.md`; this file fixes the contracts.

## Goals / Non-Goals

**Goals:** the envelope, a bound with a cursor, shortened text and typed errors for `sample_messages`.

**Non-Goals:** another selection of messages, reading the ledger, a change of the LINE read or its cache, a new error code.

## Decisions

### Arguments

All fields are `z.unknown().optional()` with `.meta()` in a `z.looseObject`, as in `list_transactions`. The handler checks them
in this order, before any read; `details.field` names the argument.

| Argument | Rule |
| --- | --- |
| any other name | refused, `field` is that name |
| `chatMid` | required, `parseLineSourceId` |
| `count` | integer 1 to 50, default 20 |
| `since`, `until` | `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, after a day optionally a time `hh:mm[:ss[.fff]]` behind `T` or a space, with `Z` or `±hh:mm`; a time without an offset is UTC, not the server's zone; a day must exist (`isDay`) and the result must be a real instant, so a month, hour, minute or offset out of range is refused, `24:00` included (hour 00 to 23). In `until` a bare year, month or day includes all of it |
| `cursor` | only with `since`; list name `messages`, fingerprint of `{ chatMid, sinceMs, untilMs }`, position `[time in ms, id]` |

The fingerprint uses instants, so `2026-05-01` and `2026-05-01T00:00:00Z` are one query. `count` is not in it.

### Read and page

1. Without `since`: `reader.getMessages(chatMid, count)`. With it: `reader.getMessagesInRange(chatMid, sinceMs)`. As today.
2. Keep text messages up to `until`; sort by time, then by id in code unit order. The cache fixes no order for equal times.
3. Take the first `count` messages after the cursor's position. `next_cursor` is the position of the last one when more
   follow, else `null`. Without `since` the read already returns at most `count`, so it is always `null`.

A message that arrives between pages is normally newer and is returned by a later page. One that lands behind the cursor is
missed by this pass and found by the next, as the RFC agrees for every list.

### Answer

```json
{
  "messages": [{ "time": "2026-05-01T00:00:00.000Z", "raw_text": "…" }],
  "next_cursor": null,
  "preset_suggestions": [{ "preset_name": "scb", "matched_count": 3, "description": "…" }]
}
```

No messages is a success with empty lists. `detectPresets` gets the page with its full texts, before they are shortened.

### Errors

| Cause | Code | Rest |
| --- | --- | --- |
| Argument | `invalid_argument` | `details.field` |
| `classifyLineReadError` says `session_expired`: HTTP 401, no credentials | `line_session_expired` | its fixed message; `action`: sign in to LINE again |
| Any other failure of opening the reader or reading, the cache included | `internal_error` | `details.reason: line_unavailable`, the fixed message, `action`: try again later; one line on stderr with the class name of the failure only |
| `RegexExecutionError` of the suggestions | `internal_error` | `details.reason: template_check_failed`; its message names the template, never message text |
| Anything else | `internal_error` | the fixed message of `runTool` |

`readFromLine` in `packages/bank-mcp/src/line-read-failure.ts` does the two middle rows. It stands outside `ledger/`, because it
imports `line-client`. The text of a failed read is never passed on: a JSON error can quote a LINE answer.
A template file that is no valid JSON fails in `runTool` as in `manage_templates`, which logs its stack; that is not changed here.

`line-client` exports `classifyLineReadError`, `LineHttpError` and `LineNotAuthenticatedError`. `createRequestClientFactory`
throws the last one, with the same text, when an account has no credentials, so messenger tools answer as before.

## Risks / Trade-offs

- [A 401 after a token refresh that failed with 5xx is named an expired session; the typed range fetch would name it an outage]
  → rare, and signing in again helps too. The ledger tools are not affected.
- [An imported message that LINE serves again takes LINE's time, and can move over the cursor between two pages, so one message is
  repeated or missed; an export imported while paging can add messages behind the cursor] → only while paging; a new pass is right.
- [Each page reads the whole range from the cache and asks LINE for new messages] → one LINE request a page, as a call costs today.
- [One saved template that times out fails every call] → as today; the error names it.

## Migration Plan

None. No stored data changes; a rollback restores the text answer.

## Open Questions

None.
