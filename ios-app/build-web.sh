#!/bin/sh
# Xcode runs this before each build: the web Manager (../web-app) into Web/, which goes inside the app.
# Without Node.js it keeps the Web/ that is there.
set -e
cd "$(dirname "$0")"
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin"
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true
if [ -f Web/index.html ] && [ -z "$(find ../web-app/src ../web-app/public ../web-app/index.html ../web-app/package-lock.json -newer Web/index.html 2>/dev/null | head -1)" ]; then
  exit 0
fi
if [ -d ../web-app ] && command -v npm >/dev/null; then
  (cd ../web-app && { [ -d node_modules ] || npm ci; } && npm run build)
  rm -rf Web
  cp -R ../web-app/dist Web
  touch Web/index.html
elif [ -f Web/index.html ]; then
  echo "warning: Node.js isn't installed, so the app gets the web Manager already in Web/"
else
  echo "error: install Node.js (https://nodejs.org) so that the web Manager can be built"
  exit 1
fi
