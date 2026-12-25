// Web Bluetooth for the page, which iOS doesn't have: just what web-app/src/ble/webBluetooth.ts uses, over the app's
// own Bluetooth (WebPage.swift). Turning it off here lets go of the page's side only: the MIDI bridge keeps the pedal.
(() => {
  const ask = (message) =>
    window.webkit.messageHandlers.openStomp.postMessage(message).catch((err) => {
      throw new Error(typeof err === "string" ? err : (err?.message ?? String(err)));
    });
  const toText = (bytes) => btoa(String.fromCharCode(...bytes));
  const toBytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

  const characteristic = new EventTarget();
  characteristic.startNotifications = async () => characteristic;
  characteristic.writeValueWithoutResponse = (bytes) => ask({ op: "write", data: toText(bytes) });

  const server = { getPrimaryService: async () => ({ getCharacteristic: async () => characteristic }) };

  let current = null;
  const deviceOf = ({ id, name }) => {
    const device = new EventTarget();
    device.id = id;
    device.name = name;
    device.gatt = {
      connected: false,
      connect: async () => {
        await ask({ op: "connect", id });
        device.gatt.connected = true;
        current = device;
        return server;
      },
      disconnect: () => {
        device.gatt.connected = false;
        if (current === device) current = null;
        ask({ op: "detach" }).catch(() => {});
      },
    };
    return device;
  };

  Object.defineProperty(navigator, "bluetooth", {
    value: { requestDevice: async () => deviceOf(await ask({ op: "request" })) },
  });

  window.openStompApp = {
    /** The app's page of devices and the MIDI bridge. */
    showDevices: () => void ask({ op: "devices" }).catch(() => {}),
    // from the app
    packet: (text) => {
      characteristic.value = new DataView(toBytes(text).buffer);
      characteristic.dispatchEvent(new Event("characteristicvaluechanged"));
    },
    gone: () => {
      const device = current;
      current = null;
      if (!device) return;
      device.gatt.connected = false;
      device.dispatchEvent(new Event("gattserverdisconnected"));
    },
  };
})();
