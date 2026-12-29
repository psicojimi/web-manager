# Open Stomp Manager (single app) for the Mac

Needs Xcode's command line tools, Node.js, pnpm, Rust, and `open-stomp-lib` v0.8.0 cloned beside this repository.

```
./mac-app/install.sh
```

Installs `/Applications/Open Stomp Manager.app`. The original Manager is kept as `Open Stomp Manager (anterior).app`
(another identifier). Both use `Documents/Open Stomp` (backups, data, firmware). Don't run both with the pedal plugged
in. To go back: delete the new one and rename the old one.

To pull, build, install and open in one step: `./actualizar-mac.sh` at the root.
