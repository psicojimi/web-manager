# Open Stomp for the Mac

Needs Xcode's command line tools, Node.js, pnpm, Rust, and `open-stomp-lib` v0.8.0 cloned beside this repository.

```
./mac-app/build.sh
open "target/release/bundle/macos/Open Stomp.app"
```

The desktop Manager is not touched: this is another app, with its own identifier. Both use `Documents/Open Stomp`
(backups, data, firmware). Don't run both with the pedal plugged in.
