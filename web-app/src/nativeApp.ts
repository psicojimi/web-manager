/** In the iPhone and iPad app (ios-app/OpenStomp/bluetooth.js); undefined in a browser. */
export const nativeApp = (window as { openStompApp?: { showDevices: () => void } }).openStompApp;
