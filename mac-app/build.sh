#!/bin/sh
# Builds the single app ("Open Stomp Manager") for this Mac: the iPhone and iPad app's pages on the desktop Manager's engine.
set -e
root=$(cd "$(dirname "$0")/.." && pwd)
(cd "$root/web-app" && npm ci && npm run build)
cd "$root/app"
pnpm install --frozen-lockfile
pnpm bundle-effects
STOMP_SINGLE=1 pnpm tauri build --bundles app --config ../mac-app/tauri.mac.json
echo
echo "Done: $root/target/release/bundle/macos/Open Stomp Manager.app"
