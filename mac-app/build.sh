#!/bin/sh
# Builds "Open Stomp" for this Mac: the iPhone and iPad app's pages on the desktop Manager's engine.
set -e
root=$(cd "$(dirname "$0")/.." && pwd)
(cd "$root/web-app" && npm ci && npm run build)
cd "$root/app"
pnpm install --frozen-lockfile
# the Manager's own screens, for the second window
pnpm exec vite build --base /manager/ --outDir ../web-app/dist/manager --emptyOutDir
pnpm bundle-effects
STOMP_SINGLE=1 pnpm tauri build --bundles app --config ../mac-app/tauri.mac.json
echo
echo "Done: $root/target/release/bundle/macos/Open Stomp.app"
