#!/bin/bash
# Rebuilds the app and replaces the copy in /Applications that the Dock opens.
# Usage: npm run install-app
set -euo pipefail

cd "$(dirname "$0")/.."
APP_NAME="Expense Tracker.app"
BUILT="dist/mac-arm64/$APP_NAME"
INSTALLED="/Applications/$APP_NAME"

npm run package

if [[ ! -d "$BUILT" ]]; then
    echo "Build not found at $BUILT" >&2
    exit 1
fi

# Quit the running app so its files can be replaced.
if pgrep -f "$INSTALLED/Contents/MacOS/" >/dev/null; then
    echo "Quitting Expense Tracker..."
    osascript -e 'tell application "Expense Tracker" to quit' || true
    for _ in {1..20}; do
        pgrep -f "$INSTALLED/Contents/MacOS/" >/dev/null || break
        sleep 0.5
    done
fi

echo "Installing to $INSTALLED..."
rm -rf "$INSTALLED"
ditto "$BUILT" "$INSTALLED"
echo "Done. Open Expense Tracker from the Dock."
