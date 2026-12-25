import { hexBytes, logDebug } from "./debugLog";
import { BLE_MIDI_CHAR_UUID, BLE_MIDI_SERVICE_UUID } from "./tunnel";
import { SysexAssembler, type LinkTransport, type MidiPortInfo } from "./webMidi";

/** How long a write may take. */
const WRITE_MS = 1500;
/** How long one attempt to connect again may take. */
const RECONNECT_MS = 10000;

export function hasWebBluetooth(): boolean {
  return typeof navigator !== "undefined" && typeof (navigator as any).bluetooth?.requestDevice === "function";
}

/**
 * BLE-MIDI 1.0 packetizer for outgoing SysEx messages (F0 ... F7).
 *
 * Rules (Apple/MMA BLE-MIDI 1.0 spec):
 * - Every BLE packet starts with a header byte (bit 7 = 1, bits 5..0 = timestamp high 6 bits).
 * - First SysEx packet: [hdr, ts, F0, data..., (ts, F7 if fits)]
 * - Continuation packet: [hdr, data..., (ts, F7 if fits)]
 * - Safe default chunk size is 20 bytes (works even when ATT MTU is minimum 23).
 */
export function encodeBleMidiSysex(sysex: Uint8Array, mtuPayload = 20): Uint8Array[] {
  const packets: Uint8Array[] = [];
  const hdr = 0x80;
  const ts = 0x80;
  let i = 0;
  let first = true;

  while (i < sysex.length) {
    const pkt: number[] = [hdr];
    if (first) {
      pkt.push(ts);
      first = false;
    }

    while (i < sysex.length) {
      const b = sysex[i] & 0xff;
      if (b === 0xf7) {
        // Terminating F7 must be preceded by a timestamp byte
        if (pkt.length + 2 <= mtuPayload) {
          pkt.push(ts, 0xf7);
          i += 1;
        }
        break;
      }
      if (pkt.length + 1 <= mtuPayload) {
        pkt.push(b);
        i += 1;
      } else {
        break;
      }
    }

    packets.push(new Uint8Array(pkt));
  }

  return packets;
}

/**
 * Strips BLE-MIDI 1.0 header & timestamp bytes from an incoming GATT notification
 * and emits raw MIDI bytes suitable for SysexAssembler.
 */
export function decodeBleMidiPacket(packet: ArrayLike<number>): Uint8Array {
  if (packet.length < 2) return new Uint8Array(0);
  const out: number[] = [];
  // Byte 0 is the BLE-MIDI header (0x80..0xBF)
  for (let i = 1; i < packet.length; i++) {
    const b = packet[i] & 0xff;
    // Skip timestamp bytes (bit 7 set):
    // In BLE-MIDI, timestamps precede status bytes (including F0 and F7).
    // Note: if b is a timestamp followed by a status byte (>=0x80), skip b.
    if (b >= 0x80) {
      if (i + 1 < packet.length && (packet[i + 1] & 0xff) >= 0x80) {
        continue; // b is timestamp before status byte
      }
      // If b itself is F0 or F7 (preceded by timestamp or at start), keep it
      if (b === 0xf0 || b === 0xf7) {
        out.push(b);
      }
      continue;
    }
    out.push(b);
  }
  return new Uint8Array(out);
}

export class WebBluetoothTransport implements LinkTransport {
  readonly kind = "webbluetooth" as const;
  onSysex: ((data: Uint8Array) => void) | null = null;
  onStateChange: ((connected: boolean) => void) | null = null;
  onDebug: ((msg: string) => void) | null = null;

  private device: any = null;
  private characteristic: any = null;
  private assembler = new SysexAssembler();
  private txChain: Promise<void> = Promise.resolve();
  private rxCount = 0;

  async listPorts(): Promise<MidiPortInfo[]> {
    // Web Bluetooth uses a user-triggered device picker instead of listing ports
    return [];
  }

  async connect(): Promise<MidiPortInfo> {
    if (!hasWebBluetooth()) {
      throw new Error("Web Bluetooth no está disponible en este navegador.");
    }
    this.disconnect();

    logDebug("BT", "Requesting BLE-MIDI device...");
    const device = await (navigator as any).bluetooth.requestDevice({
      filters: [{ services: [BLE_MIDI_SERVICE_UUID] }],
    });
    this.device = device;
    device.addEventListener("gattserverdisconnected", () => {
      if (this.device !== device) return;
      logDebug("BT", "GATT server disconnected");
      this.onDebug?.("Bluetooth disconnected");
      this.characteristic = null;
      this.onStateChange?.(false);
    });
    await this.open(device);
    return { id: device.id, name: device.name || "Open Stomp (BLE)" };
  }

  async reconnect(): Promise<void> {
    const { device } = this;
    if (!device) throw new Error("No pedal to go back to");
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        device.gatt.disconnect(); // (gives up the attempt)
        reject(new Error("The pedal is out of reach"));
      }, RECONNECT_MS);
    });
    await Promise.race([this.open(device), late]).finally(() => clearTimeout(timer));
  }

  private async open(device: any): Promise<void> {
    this.assembler.reset();
    this.rxCount = 0;
    logDebug("BT", `Connecting GATT to "${device.name || device.id}"...`);
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(BLE_MIDI_SERVICE_UUID);
    const char = await service.getCharacteristic(BLE_MIDI_CHAR_UUID);
    char.addEventListener("characteristicvaluechanged", this.onValue);
    await char.startNotifications();
    if (this.device !== device) throw new Error("Disconnected");
    this.characteristic = char;
    const info = `BLE-MIDI ready: "${device.name || device.id}"`;
    logDebug("BT", info);
    this.onDebug?.(info);
    this.onStateChange?.(true);
  }

  /** (one function for every connection: adding it to the same characteristic again changes nothing) */
  private onValue = (ev: any) => {
    const view: DataView | undefined = ev?.target?.value;
    if (!view || view.byteLength === 0) return;
    const raw = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    this.rxCount += 1;
    if (this.rxCount <= 50) {
      logDebug("BT-RX", `#${this.rxCount} (${raw.length}B): ${hexBytes(raw, 48)}`);
    }
    const midi = decodeBleMidiPacket(raw);
    this.assembler.push(midi, (msg) => {
      if (this.rxCount <= 50) {
        logDebug("RX-SYSEX", `(${msg.length}B): ${hexBytes(msg, 48)}`);
      }
      this.onSysex?.(msg);
    });
  };

  disconnect(): void {
    this.assembler.reset();
    const { device } = this;
    this.characteristic = null;
    this.device = null;
    try {
      device?.gatt?.disconnect(); // (also an attempt under way)
    } catch {
      // ignore
    }
  }

  send(sysex: Uint8Array): void {
    if (!this.characteristic) {
      logDebug("BT-TX-ERR", "No BLE characteristic open");
      return;
    }
    const packets = encodeBleMidiSysex(sysex, 20);
    logDebug("BT-TX", `(${sysex.length}B -> ${packets.length} pkt): ${hexBytes(sysex, 48)}`);
    for (const pkt of packets) {
      this.txChain = this.txChain
        .then(async () => {
          if (!this.characteristic) return;
          const c = this.characteristic;
          const write: Promise<void> = c.writeValueWithoutResponse ? c.writeValueWithoutResponse(pkt) : c.writeValue(pkt);
          // some browsers never settle a write: the ones after it would wait for ever
          let timer: ReturnType<typeof setTimeout>;
          const late = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("no answer from the browser")), WRITE_MS);
          });
          await Promise.race([write, late]).finally(() => clearTimeout(timer));
        })
        .catch((err) => {
          const msg = `BT write error: ${err instanceof Error ? err.message : String(err)}`;
          logDebug("BT-TX-ERR", msg);
          this.onDebug?.(msg);
        });
    }
  }
}
