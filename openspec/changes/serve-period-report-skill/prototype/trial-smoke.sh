#!/usr/bin/env bash
# Starts each scenario of the Skill trial with an invented sign-in, asks no agent, and checks the start, the end and the clean-up,
# also of a trial that is stopped while it starts.
set -euo pipefail
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
echo '{"claudeAiOauth":{"accessToken":"invented","refreshToken":"must-not-be-copied"}}' > "$tmp/sign-in.json"
fail() { echo "$1"; cat "$log"; exit 1; }
start() {
  log="$tmp/$1.log"
  TMPDIR="$tmp" TS_NODE_PROJECT=tsconfig.base.json TS_NODE_IGNORE_DIAGNOSTICS=5011 \
    node -r ts-node/register/transpile-only tests/support/skill-trial.ts "$1" "$tmp/sign-in.json" > "$log" 2>&1 & pid=$!
}
# until_true <command>: at most a minute, while the helper runs
until_true() {
  for _ in $(seq 300); do if "$@"; then return; fi; kill -0 $pid 2>/dev/null || fail 'the helper ended'; sleep 0.2; done
  fail "not reached: $*"
}
# Stops the helper with two signals, as an impatient person does, and finds no folder and no process of it.
stop() {
  kill -INT "$1"; sleep 0.3; kill -INT "$1" 2>/dev/null || true; wait $pid || fail 'the helper failed'
  if compgen -G "$tmp/skill-trial-*" > /dev/null; then fail 'a folder is left'; fi
  if grep -lsa "TMPDIR=$tmp" /proc/[0-9]*/environ; then fail 'a process is left'; fi
}
trial() {
  start "$1"; until_true grep -q '"command"' "$log"
  local root; root=$(compgen -G "$tmp/skill-trial-*")
  grep -q invented "$root/config/.credentials.json" || fail 'no sign-in'
  if grep -rq must-not-be-copied "$root/config"; then fail 'the refresh token was copied'; fi
  test -z "$(ls -A "$root/work")" || fail 'the working folder is not empty'
  stop "$(sed -n 's/^  "pid": \([0-9]*\),$/\1/p' "$log")"
  grep -q skill-trial-ledger "$log" || fail 'no state of the ledger'
}
folder() { compgen -G "$tmp/skill-trial-*" > /dev/null; }
start empty; until_true folder; stop $pid
trial empty; grep -q setup_required "$log" || fail 'the ledger is not empty'
trial period-report; grep -q VND "$log" || fail 'no unvalued amount'; grep -q '"unavailable"' "$log" || fail 'LINE can be read'
echo 'trial helper: ok'
