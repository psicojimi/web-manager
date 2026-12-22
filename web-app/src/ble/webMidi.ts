import { isOpenStompName } from "./tunnel";

export interface MidiPortInfo {
  id: string;
  name: string;
  manufacturer?: string;
}

export interface LinkTransport {
  readonly kind: "webmidi" | "webbluetooth" | "replay";
  onSysex: ((data: Uint8Array) => void) | null;
  onStateChange: ((connected: boolean) => void) | null;
  listPorts(): Promise<MidiPortInfo[]>;
  connect(portId?: string): Promise<MidiPortInfo>;
  disconnect(): void;
  send(sysex: Uint8Array): void;
}

export function hasWebMidi(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function";
}

export class WebMidiTransport implements LinkTransport {
  readonly kind = "webmidi" as const;
  onSysex: ((data: Uint8Array) => void) | null = null;
  onStateChange: ((connected: boolean) => void) | null = null;

  private access: MIDIAccess | null = null;
  private input: MIDIInput | null = null;
  private output: MIDIOutput | null = null;

  private async ensureAccess(): Promise<MIDIAccess> {
    if (this.access) return this.access;
    if (!hasWebMidi()) {
      throw new Error("Web MIDI API not available in this browser.");
    }
    this.access = await navigator.requestMIDIAccess({ sysex: true });
    this.access.onstatechange = () => {
      if (this.input && this.input.state === "disconnected") {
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
      if (o.name) outNames.add(o.name);
      outIds.add(o.id);
    });
    const ports: MidiPortInfo[] = [];
    access.inputs.forEach((inp) => {
      const name = inp.name || inp.id;
      if (outNames.has(name) || outIds.size > 0) {
        ports.push({
          id: inp.id,
          name,
          manufacturer: inp.manufacturer || undefined,
        });
      }
    });
    // Prefer Open Stomp ports first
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
    const output =
      outputs.find((o) => o.name === inputName) ??
      outputs.find((o) => isOpenStompName(o.name || "")) ??
      outputs[0];

    if (!output) {
      throw new Error("No matching MIDI output port found.");
    }

    this.input = input;
    this.output = output;
    input.onmidimessage = (ev: MIDIMessageEvent) => {
      const data = ev.data;
      if (!data || data.length === 0) return;
      if (data[0] === 0xf0 && data[data.length - 1] === 0xf7) {
        this.onSysex?.(new Uint8Array(data));
      }
    };
    await input.open();
    await output.open();
    this.onStateChange?.(true);
    return {
      id: input.id,
      name: input.name || input.id,
      manufacturer: input.manufacturer || undefined,
    };
  }

  disconnect(): void {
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

  send(sysex: Uint8Array): void {
    if (!this.output) return;
    this.output.send(sysex);
  }
}
