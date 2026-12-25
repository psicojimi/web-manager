import { hexBytes, logDebug } from "./debugLog";
import { isOpenStompName } from "./tunnel";

export interface MidiPortInfo {
  id: string;
  name: string;
  manufacturer?: string;
}

export interface LinkTransport {
  readonly kind: "webmidi" | "webbluetooth" | "webserial" | "replay";
  onSysex: ((data: Uint8Array) => void) | null;
  /** A plain line of text (USB) instead of the SysEx tunnel: what came in, and its way out. */
  onText?: ((bytes: Uint8Array) => void) | null;
  sendText?(bytes: Uint8Array): void;
  onStateChange: ((connected: boolean) => void) | null;
  onDebug?: ((msg: string) => void) | null;
  listPorts(): Promise<MidiPortInfo[]>;
  connect(portId?: string): Promise<MidiPortInfo>;
  disconnect(): void;
  /** Opens the pedal of the last connection again, without asking which; throws while it is out of reach. */
  reconnect?(): Promise<void>;
  send(sysex: Uint8Array): void;
  /** Send through the next port that may be the pedal's (a phone can list it twice, one of them dead). */
  nextOutput?(): void;
}

export function hasWebMidi(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function";
}

/**
 * Reassembles SysEx messages (F0 ... F7) across fragmented MIDIMessageEvents.
 * Some BLE-MIDI stacks (including iOS CoreMIDI / MIDIWeb Browser) split long SysEx
 * messages across multiple events or deliver several messages back-to-back.
 */
export class SysexAssembler {
  private buf: number[] = [];
  private active = false;

  push(data: ArrayLike<number>, onMessage: (msg: Uint8Array) => void): void {
    for (let i = 0; i < data.length; i++) {
      const b = data[i] & 0xff;
      // Ignore MIDI System Real-Time messages (0xF8..0xFF), allowed anywhere inside SysEx
      if (b >= 0xf8) continue;

      if (b === 0xf0) {
        this.active = true;
        this.buf = [0xf0];
      } else if (b === 0xf7) {
        if (this.active) {
          this.buf.push(0xf7);
          const msg = new Uint8Array(this.buf);
          this.active = false;
          this.buf = [];
          onMessage(msg);
        }
      } else if (b < 0x80) {
        if (this.active) {
          this.buf.push(b);
          if (this.buf.length > 4096) {
            this.active = false;
            this.buf = [];
          }
        }
      } else {
        this.active = false;
        this.buf = [];
      }
    }
  }

  reset(): void {
    this.active = false;
    this.buf = [];
  }
}

export class WebMidiTransport implements LinkTransport {
  readonly kind = "webmidi" as const;
  onSysex: ((data: Uint8Array) => void) | null = null;
  onStateChange: ((connected: boolean) => void) | null = null;
  onDebug: ((msg: string) => void) | null = null;

  private access: MIDIAccess | null = null;
  private input: MIDIInput | null = null;
  private output: MIDIOutput | null = null;
  private outputs: MIDIOutput[] = [];
  private last: MidiPortInfo | null = null;
  private assembler = new SysexAssembler();
  private rawRxCount = 0;

  private async ensureAccess(): Promise<MIDIAccess> {
    if (this.access) return this.access;
    if (!hasWebMidi()) {
      throw new Error("Web MIDI API not available in this browser.");
    }
    logDebug("MIDI", "Calling navigator.requestMIDIAccess({ sysex: true })...");
    this.access = await navigator.requestMIDIAccess({ sysex: true });
    logDebug("MIDI", `MIDIAccess ready sysexEnabled=${String((this.access as any).sysexEnabled)}`);
    this.access.onstatechange = (ev: MIDIConnectionEvent) => {
      const p = ev.port;
      if (p) {
        logDebug("MIDI", `statechange type=${p.type} name="${p.name}" state=${p.state} conn=${p.connection}`);
      }
      if (p && this.input && p.id === this.input.id && p.state === "disconnected") {
        this.onDebug?.(`MIDI port disconnected: ${p.name || p.id}`);
        this.onStateChange?.(false);
      }
    };
    return this.access;
  }

  async listPorts(): Promise<MidiPortInfo[]> {
    const access = await this.ensureAccess();
    const outIds = new Set<string>();
    const outNames = new Set<string>();
    access.outputs.forEach((o) => {
      logDebug("PORT-OUT", `id=${o.id} name="${o.name}" mfr="${o.manufacturer}" state=${o.state} conn=${o.connection}`);
      if (o.name) outNames.add(o.name);
      outIds.add(o.id);
    });
    const ports: MidiPortInfo[] = [];
    access.inputs.forEach((inp) => {
      logDebug("PORT-IN", `id=${inp.id} name="${inp.name}" mfr="${inp.manufacturer}" state=${inp.state} conn=${inp.connection}`);
      const name = inp.name || inp.id;
      if (outNames.has(name) || outIds.size > 0) {
        ports.push({
          id: inp.id,
          name,
          manufacturer: inp.manufacturer || undefined,
        });
      }
    });
    ports.sort((a, b) => {
      const am = isOpenStompName(a.name) ? 0 : 1;
      const bm = isOpenStompName(b.name) ? 0 : 1;
      return am - bm || a.name.localeCompare(b.name);
    });
    return ports;
  }

  async connect(portId?: string): Promise<MidiPortInfo> {
    const access = await this.ensureAccess();
    this.disconnect();
    this.assembler.reset();
    this.rawRxCount = 0;

    const inputs = Array.from(access.inputs.values());
    const outputs = Array.from(access.outputs.values());

    const input =
      (portId ? inputs.find((i) => i.id === portId) : undefined) ??
      inputs.find((i) => isOpenStompName(i.name || "")) ??
      inputs[0];

    if (!input) {
      throw new Error("No MIDI input port found.");
    }

    const inputName = input.name || "";
    const rank = (o: MIDIOutput) =>
      (o.state === "disconnected" ? 4 : 0) + (o.name === inputName ? 0 : isOpenStompName(o.name || "") ? 1 : 2);
    outputs.sort((a, b) => rank(a) - rank(b));
    const named = outputs.filter((o) => o.name === inputName || isOpenStompName(o.name || ""));
    this.outputs = named.length > 0 ? named : outputs.slice(0, 1);
    const output = outputs[0];

    if (!output) {
      throw new Error("No matching MIDI output port found.");
    }

    this.input = input;
    this.output = output;

    await input.open();
    await output.open();

    input.onmidimessage = (ev: MIDIMessageEvent) => {
      const data = ev.data;
      if (!data || data.length === 0) return;
      this.rawRxCount += 1;
      if (this.rawRxCount <= 50) {
        logDebug("RX-RAW", `#${this.rawRxCount} (${data.length}B): ${hexBytes(data, 48)}`);
      }
      this.assembler.push(data, (msg) => {
        if (this.rawRxCount <= 50) {
          logDebug("RX-SYSEX", `(${msg.length}B): ${hexBytes(msg, 48)}`);
        }
        this.onSysex?.(msg);
      });
    };

    const msg = `Opened IN="${input.name || input.id}" (${input.state}/${input.connection}) OUT="${output.name || output.id}" (${output.state}/${output.connection})`;
    logDebug("MIDI", msg);
    this.onDebug?.(msg);
    this.onStateChange?.(true);
    this.last = {
      id: input.id,
      name: input.name || input.id,
      manufacturer: input.manufacturer || undefined,
    };
    return this.last;
  }

  async reconnect(): Promise<void> {
    const { last } = this;
    const inputs = last ? Array.from((await this.ensureAccess()).inputs.values()).filter((i) => i.state === "connected") : [];
    const input = inputs.find((i) => i.id === last?.id) ?? inputs.find((i) => i.name === last?.name);
    if (!input) throw new Error("The pedal's MIDI port isn't back yet");
    await this.connect(input.id);
  }

  disconnect(): void {
    this.assembler.reset();
    if (this.input) {
      this.input.onmidimessage = null;
      try {
        this.input.close();
      } catch {
        // ignore
      }
      this.input = null;
    }
    if (this.output) {
      try {
        this.output.close();
      } catch {
        // ignore
      }
      this.output = null;
    }
  }

  nextOutput(): void {
    if (!this.output || this.outputs.length < 2) return;
    this.output = this.outputs[(this.outputs.indexOf(this.output) + 1) % this.outputs.length];
    const msg = `Trying OUT="${this.output.name || this.output.id}" id=${this.output.id} (${this.output.state})`;
    logDebug("MIDI", msg);
    this.onDebug?.(msg);
  }

  send(sysex: Uint8Array): void {
    if (!this.output) {
      logDebug("TX-ERR", "No MIDI output open");
      this.onDebug?.("TX skipped: no MIDI output open");
      return;
    }
    try {
      logDebug("TX-RAW", `(${sysex.length}B): ${hexBytes(sysex, 48)}`);
      this.output.send(sysex);
    } catch (err) {
      const errMsg = `TX error (${sysex.length}B): ${err instanceof Error ? err.message : String(err)}`;
      logDebug("TX-ERR", errMsg);
      this.onDebug?.(errMsg);
    }
  }
}
