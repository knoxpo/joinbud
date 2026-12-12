#!/usr/bin/env bash
# This fixture only runs inside the job's private virtual X server.
set -euo pipefail
[[ "$GITHUB_ACTIONS" == true && "$DISPLAY" == :* && -n "$XVFB_FIXTURE" ]]
out=test-results/zed-host
trace="$out/trace.jsonl"
: > "$trace"
echo '[{"context":"Editor","bindings":{"ctrl-alt-g":"editor::ToggleCodeActions"}}]' > .tools/editors/zed-profile/config/keymap.json
bun scripts/zed-test.ts --refactor &
test_pid=$!
trap 'kill -INT "$test_pid" 2>/dev/null || true' EXIT
wait_for() {
  for i in {1..150}; do
    if grep -q "$1" "$trace"; then return; fi
    kill -0 "$test_pid" || break
    sleep .2
  done
  tail -35 "$trace"
  exit 1
}
wait_for offeredRefactor
window=$(xdotool search --onlyvisible --name 'joinbud-zed-verification.ts' | head -1)
xdotool windowfocus --sync "$window"
xdotool key ctrl+alt+g
sleep 1
xdotool key Return
wait_for resolvedRefactor
wait_for 'textDocument/didChange'
xdotool key ctrl+s
wait "$test_pid"
trap - EXIT
