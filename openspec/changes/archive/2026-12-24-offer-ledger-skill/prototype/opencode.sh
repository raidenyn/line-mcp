#!/usr/bin/env bash
# The weekly report on OpenCode, with the skill installed, a home folder of its own and a free model that needs no sign-in.
# opencode.sh <output of `pnpm run skill-trial period-report ...`> <file for the raw session>
set -euo pipefail
ready=$(sed -n '/^{/,$p' "$1" | jq -s '.[0]')
root=$(mktemp -d); trap 'rm -rf "$root"' EXIT
mkdir -p "$root/work" "$root/home/.config/opencode" "$root/home/.claude/skills/expense-ledger"
cp packages/bank-mcp/docs/skills/expense-ledger.md "$root/home/.claude/skills/expense-ledger/SKILL.md"
# Without the tools that would reach the files or the shell of this machine.
denied='["shell", "bash", "edit", "write", "patch", "read", "glob", "grep", "list", "webfetch", "websearch", "subagent", "task"]'
jq --argjson denied "$denied" '{permission: ($denied | map({(.): "deny"}) | add), mcp: {line: {type: "remote", url: .mcpServers.line.url, headers: .mcpServers.line.headers, oauth: false}}}' <<<"$ready" > "$root/home/.config/opencode/opencode.json"
out=$(realpath -m "$2")
(cd "$root/work" && timeout 280 env -i PATH="$PATH" LANG=C.UTF-8 HOME="$root/home" opencode run --standalone --auto --format json \
  -m "${MODEL:-opencode/deepseek-v4.1-flash-free}" "${REQUEST:-Give me the weekly report.}" </dev/null > "$out")
jq -r 'if .type == "text" then "TEXT \(.part.text)" elif .part.tool? then "CALL \(.part.tool) \(.part.state.input | tostring) \(.part.state.status)" elif .type == "error" then "ERROR \(.error)" else empty end' "$out"
