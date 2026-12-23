---
pointer: "Never edit LTSM assets, credentials, `.git/` or `data/`"
protects: ["packages/line-client/assets/ltsm/", ".git/", "data/", ".env", ".line-auth.json", ".line-mcp-tokens.json"]
---

Never edit these files. `packages/line-client/assets/ltsm/` holds proprietary LINE artifacts, see
`packages/line-client/THIRD_PARTY_NOTICES.md`. The others hold credentials, runtime data or git's own state: ask the
owner to change them. Do not work around this with a shell command.
