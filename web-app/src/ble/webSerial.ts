import { logDebug } from "./debugLog";
import type { LinkTransport, MidiPortInfo } from "./webMidi";

/** The pedal's USB ids (app/src-tauri/src/fw.rs IDS). */
const IDS = [
  { usbVendorId: 0x3962, usbProductId: 0x2000 },
  { usbVendorId: 0x1209, usbProductId: 0x0001 },
];

export const hasWebSerial = (): boolean => typeof navigator !== "undefined" && typeof (navigator as any).serial?.requestPort === "function";

/** The pedal on a USB cable: its command line as plain text, with no need of the Bluetooth tunnel. */
export class WebSerialTransport implements LinkTransport {
  readonly kind = "webserial" as const;
  onSysex: ((data: Uint8Array) => void) | null = null;
  onText: ((bytes: Uint8Array) => void) | null = null;
  onStateChange: ((connected: boolean) => void) | null = null;

  private port: any = null;
  private reader: any = null;
  private writer: any = null;
  private last: any = null;

  async listPorts(): Promise<MidiPortInfo[]> {
    return [];
  }

  async connect(): Promise<MidiPortInfo> {
    await this.close();
    const port = await (navigator as any).serial.requestPort({ filters: IDS });
    this.last = port;
    await this.open(port);
    return { id: "usb", name: "Open Stomp (USB)" };
  }

  /** The cable is back: the browser lists the ports it was allowed before. */
  async reconnect(): Promise<void> {
    const known: any[] = await (navigator as any).serial.getPorts();
    const port = known.includes(this.last) ? this.last : known.find((p) => IDS.some((i) => i.usbProductId === p.getInfo().usbProductId && i.usbVendorId === p.getInfo().usbVendorId));
    if (!port) throw new Error("The pedal isn't on the cable");
    this.last = port;
    await this.open(port);
  }

  private async open(port: any): Promise<void> {
    try {
      await port.open({ baudRate: 115200, bufferSize: 65536 });
    } catch (err) {
      throw new Error(`The USB port can't be opened: close Open Stomp Manager if it is running. (${err instanceof Error ? err.message : String(err)})`);
    }
    await port.setSignals?.({ dataTerminalReady: true });
    this.port = port;
    this.writer = port.writable.getWriter();
    void this.read(port);
  }

  private async read(port: any): Promise<void> {
    try {
      while (this.port === port && port.readable) {
        const reader = (this.reader = port.readable.getReader());
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) this.onText?.(value);
          }
        } finally {
          reader.releaseLock();
        }
        if (this.port !== port) return; // (closed here)
      }
    } catch (err) {
      logDebug("USB", `read: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (this.port !== port) return;
    await this.close();
    this.onStateChange?.(false);
  }

  private async close(): Promise<void> {
    const { port, reader, writer } = this;
    this.port = this.reader = this.writer = null;
    try {
      await reader?.cancel();
    } catch {
      // already gone
    }
    try {
      writer?.releaseLock();
      await port?.close();
    } catch {
      // already gone
    }
  }

  disconnect(): void {
    void this.close();
  }

  send(): void {
    // (no SysEx on this line)
  }

  sendText(bytes: Uint8Array): void {
    this.writer?.write(bytes).catch((err: unknown) => logDebug("USB", `write: ${err instanceof Error ? err.message : String(err)}`));
  }
}
