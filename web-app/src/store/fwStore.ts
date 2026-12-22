import { useSyncExternalStore } from "react";
import { parseNumbered, parseSettings, parseSlots, parseStatus, parseThemes, PRESETS } from "../ble/fwProto";
import { OpenStompLink, type LinkStatus } from "../ble/link";
import { hasWebMidi, WebMidiTransport, type MidiPortInfo } from "../ble/webMidi";

export type FwTab = "sound" | "eq" | "presets" | "tuner" | "looper" | "drums" | "mixer" | "settings";

export interface WebFwState {
  linkStatus: LinkStatus;
  linkDetail: string | null;
  portName: string | null;
  ports: MidiPortInfo[];
  webMidiSupported: boolean;
  connected: boolean;
  presets: (string | null)[];
  namSlots: (string | null)[];
  irSlots: (string | null)[];
  settings: Record<string, number>;
  unsaved: string[];
  themes: string[];
  error: string | null;
  activeTab: FwTab;
  selectedBlock: string;
}

const INITIAL_STATE: WebFwState = {
  linkStatus: "disconnected",
  linkDetail: null,
  portName: null,
  ports: [],
  webMidiSupported: hasWebMidi(),
  connected: false,
  presets: new Array(PRESETS).fill(null),
  namSlots: [],
  irSlots: [],
  settings: {},
  unsaved: [],
  themes: [],
  error: null,
  activeTab: "sound",
  selectedBlock: "amp",
};

let state: WebFwState = INITIAL_STATE;
let statusFields: Record<string, string> = {};
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function updateState(patch: Partial<WebFwState>) {
  state = { ...state, ...patch };
  notify();
}

const transport = new WebMidiTransport();
const link = new OpenStompLink(transport, {
  onStatusChange: (linkStatus, detail) => {
    updateState({
      linkStatus,
      linkDetail: detail ?? null,
      connected: linkStatus === "connected",
      portName: linkStatus === "connected" || linkStatus === "syncing" ? (detail ?? state.portName) : state.portName,
    });
    if (linkStatus === "connected") {
      // Request initial metadata lazily
      void refreshAll();
    }
  },
  onLine: (line) => {
    const parsed = parseStatus(line);
    if (parsed) {
      statusFields = { ...statusFields, ...parsed };
      notify();
      return;
    }
    const set = parseSettings(line);
    if (set) {
      updateState({ settings: set.values, unsaved: set.unsaved });
      return;
    }
    const th = parseThemes(line);
    if (th) {
      updateState({ themes: th });
    }
  },
  onError: (error) => {
    updateState({ error });
  },
});

export function useFwStore<T>(selector: (s: WebFwState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

export function useFwStatus(): Record<string, string> {
  return useSyncExternalStore(subscribe, () => statusFields);
}

export function setTab(activeTab: FwTab) {
  updateState({ activeTab });
}

export function setSelectedBlock(selectedBlock: string) {
  updateState({ selectedBlock });
}

export function clearError() {
  updateState({ error: null });
}

export async function scanPorts(): Promise<MidiPortInfo[]> {
  if (!hasWebMidi()) {
    updateState({ webMidiSupported: false });
    return [];
  }
  try {
    const ports = await transport.listPorts();
    updateState({ ports, error: null });
    return ports;
  } catch (err) {
    updateState({ error: err instanceof Error ? err.message : String(err) });
    return [];
  }
}

export async function connectPedal(portId?: string): Promise<void> {
  updateState({ error: null });
  try {
    await link.connect(portId);
  } catch (err) {
    updateState({ error: err instanceof Error ? err.message : String(err) });
  }
}

export function disconnectPedal(): void {
  link.disconnect();
}

export async function refreshAll(): Promise<void> {
  if (link.getStatus() !== "connected") return;
  try {
    const pLines = await link.sendCommand("presets");
    updateState({ presets: parseNumbered(pLines, PRESETS) });
  } catch {
    // ignore if busy
  }
  try {
    const namLines = await link.sendCommand("slots");
    updateState({ namSlots: parseSlots(namLines) });
  } catch {
    // ignore
  }
  try {
    const irLines = await link.sendCommand("slots ir");
    updateState({ irSlots: parseSlots(irLines) });
  } catch {
    // ignore
  }
  try {
    await link.sendCommand("settings");
  } catch {
    // ignore
  }
}

/** Optimistically update statusFields and send a coalesced `set` command. */
export function setParam(key: string, value: number | string) {
  const valStr = typeof value === "number" ? value.toFixed(3) : value;
  statusFields = { ...statusFields, [key]: valStr };
  notify();
  void link.sendCommand(`set ${key} ${valStr}`, `set:${key}`).catch((err) => {
    updateState({ error: err instanceof Error ? err.message : String(err) });
  });
}

export function sendCommand(line: string) {
  return link.sendCommand(line).catch((err) => {
    updateState({ error: err instanceof Error ? err.message : String(err) });
    return [] as string[];
  });
}

export function loadPreset(preset: number) {
  statusFields = { ...statusFields, preset: String(preset) };
  notify();
  void sendCommand(`load ${preset}`);
}

export function savePreset(preset: number, name: string) {
  const clean = name.trim().replace(/\s+/g, "_").slice(0, 23);
  const next = [...state.presets];
  next[preset - 1] = clean || `Preset_${preset}`;
  updateState({ presets: next });
  void sendCommand(`save ${preset} ${clean}`);
}

export function setScene(scene: number) {
  statusFields = { ...statusFields, scene: String(scene) };
  notify();
  void sendCommand(`scene ${scene}`);
}

export function sendLoopAction(action: string) {
  void sendCommand(`loop ${action}`);
}

export function setDrums(on: boolean) {
  statusFields = { ...statusFields, drums: on ? "1" : "0" };
  notify();
  void sendCommand(`drums ${on ? "on" : "off"}`);
}

export function setTuner(on: boolean) {
  statusFields = { ...statusFields, tuner: on ? "1" : "0" };
  notify();
  void sendCommand(`tuner ${on ? "on" : "off"}`);
}
