#!/usr/bin/env bash
# One turn of a Skill trial on Claude Code, printed as tools, calls, errors and text.
# ask.sh <output of `pnpm run skill-trial`> <file for the raw session> <request> [session id to go on with]
set -euo pipefail
export REQUEST="$3" MODEL="${MODEL:-claude-opus-5-6}"
command=$(sed -n '/^{/,$p' "$1" | jq -rs '.[0].command')
if [ -n "${4:-}" ]; then command="${command/ --output-format/ --resume $4 --output-format}"; fi
timeout 280 bash -c "$command" > "$2"
jq -r 'if .type == "system" and .subtype == "init" then "SESSION \(.session_id) tools \(.tools) skills \(.skills) servers \([.mcp_servers[].name])"
  elif .type == "assistant" then .message.content[] | if .type == "tool_use" then "CALL \(.name) \(.input | tostring)" elif .type == "text" then "TEXT \(.text)" else empty end
  elif .type == "user" then .message.content[]? | select(.is_error? == true) | "ERROR \(.content | tostring)"
  elif .type == "result" then "RESULT \(.subtype)" else empty end' "$2"
