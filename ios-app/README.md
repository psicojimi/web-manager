# Open Stomp for iPhone and iPad

The [web Manager](../web-app) as an app, over Bluetooth, with a MIDI bridge: what a Bluetooth MIDI controller (such as
the M-Vave Chocolate) sends goes to the pedal, also with the screen locked. Needs iOS or iPadOS 16.4.

## Install it from a Mac, with a free Apple account

1. Install Xcode 16 or later and [Node.js](https://nodejs.org), then open `OpenStomp.xcodeproj`.
2. **Xcode › Settings › Accounts**: add your Apple account.
3. Select **OpenStomp** at the top of the file list, then **Signing & Capabilities**, and pick your **Team** (Personal
   Team). If Xcode says the bundle identifier is taken, change it to one of your own.
4. Connect the iPhone with a cable, pick it at the top of the window and press **Run**. The first time, turn on
   **Settings › Privacy & Security › Developer Mode** on the iPhone, and trust yourself in **Settings › General › VPN &
   Device Management**.

With a free account the app stops opening after 7 days: press **Run** again. Its settings stay.

## The bridge

**Settings › MIDI bridge** in the app (or the button on the first page): choose the pedal and the controller. They
connect by themselves from then on. Closing the app from the app switcher stops the bridge.

On the controller, use messages that the pedal knows: program changes load presets, and any CC, note or program change
can be given an action on the pedal, in **Settings › MIDI › Actions**. On the Chocolate, choose **Manufacturer Control**
in CubeSuite: its four switches send CC 20 to 23.

## How it works

- `Hub.swift`: both Bluetooth connections. The page and the bridge share the pedal's.
- `bluetooth.js`: gives the page the part of Web Bluetooth it uses, so the web Manager runs as it is.
- `build-web.sh`: builds `../web-app` into `Web/` before each build.
