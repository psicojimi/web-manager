#!/bin/sh
# Xcode runs this before compiling: the engine (../ios-engine) into lib/libopen_stomp_ios.a. Needs Rust (rustup.rs) and
# open-stomp-lib next to this repository.
set -e
cd "$(dirname "$0")"
export PATH="$PATH:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin"
case "$PLATFORM_NAME" in
  iphonesimulator) target=aarch64-apple-ios-sim ;;
  *) target=aarch64-apple-ios ;;
esac
rustup target add "$target"
# (Xcode's SDKROOT is the iPhone's; build scripts run on the Mac)
env -u SDKROOT IPHONEOS_DEPLOYMENT_TARGET=16.4 cargo build --release --target "$target" --manifest-path ../ios-engine/Cargo.toml
mkdir -p lib
cp "../ios-engine/target/$target/release/libopen_stomp_ios.a" lib/

# the web Manager (../web-app) into Web/, which goes inside the app
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true
export PATH="$PATH:$HOME/.volta/bin"
(cd ../web-app && { [ -d node_modules ] || npm ci; } && npm run build)
rm -rf Web
cp -R ../web-app/dist Web
