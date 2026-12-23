# ADR: Template storage

- Status: accepted
- Date: 2026-12-23
- Issue: https://github.com/raidenyn/line-mcp/issues/140

## Context

The expense ledger reads recorded messages again when a chat's templates change, and templates gain a `timezone` and can be
switched off. The RFC requires that after a format change the previous release, v0.2.0, can still read the template files.
Templates are one JSON file per chat, `<dataRoot>/templates/<chatMid>.json`, shared by all owners.

## Decision

Keep the file and add fields: `timezone`, `active` and `active_valid_until`. A deactivated template is written with
`active: false`, `valid_until: "1970-01-01T00:00:00Z"` and, if it had its own end, that end as `active_valid_until`.
The template revision is the SHA-256 of the canonical JSON of the templates, in order, and the aliases, computed from what was loaded.

## Consequences

- v0.2.0 ignores the fields it does not know, keeps them for the templates it does not replace, and skips a template after its
  `valid_until`. A template that v0.2.0 saves again loses its timezone and deactivation; the revision changes with it.
- A file edited by hand changes the revision too.
- Saving equal content, or undoing a change before a refresh saw it, leaves the revision: there is nothing to read again.
- A later format change must keep v0.2.0 able to read the file until the M1–M4 release is out; then the fixture
  `tests/support/template-store-v0.2.0.ts` moves to the release to roll back to.

## Alternatives

- **A counter in the file.** The old release drops unknown top-level fields when it writes, so the counter would restart after
  a rollback and could repeat a value with other content; a hand edit would not be noticed.
- **Templates in `bank.db`.** Would need an old-format copy kept in step with it, for no gain in M1.
- **`valid_until` alone for deactivation.** Would overwrite the template's own end, so it could not be restored, and would not
  tell "ended" from "switched off".
