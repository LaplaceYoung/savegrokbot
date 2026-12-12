#!/bin/bash
# Relaunch Grok Bot with Chrome DevTools Protocol enabled.
# The export scripts talk to the app through this debugging port.
# Usage: ./scripts/launch-with-cdp.sh [port]     (default port 9222)
#
# IMPORTANT: fully quit Grok Bot first (Cmd+Q / right-click tray icon -> Quit),
# otherwise the existing process is reused and the flag is ignored.
PORT="${1:-9222}"

case "$(uname -s)" in
  Darwin)
    BIN="/Applications/Grok Bot.app/Contents/MacOS/Grok Bot"
    ;;
  Linux)
    BIN="$(command -v grok-bot || echo "/opt/Grok Bot/grok-bot")"
    ;;
  MINGW*|MSYS*|CYGWIN*)
    BIN="$LOCALAPPDATA/Programs/Grok Bot/Grok Bot.exe"
    ;;
esac

if [ ! -e "$BIN" ]; then
  echo "Grok Bot binary not found at: $BIN"
  echo "Edit this script or launch manually with: --remote-debugging-port=$PORT"
  exit 1
fi

echo "Launching Grok Bot with CDP on port $PORT ..."
nohup "$BIN" --remote-debugging-port="$PORT" >/dev/null 2>&1 &
sleep 4
if curl -s "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1; then
  echo "CDP is up: http://127.0.0.1:$PORT"
  echo "Now run:  node scripts/export-all.mjs"
else
  echo "CDP did not come up — is another Grok Bot instance still running?"
  exit 1
fi
