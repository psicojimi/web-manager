import { useSyncExternalStore } from "react";
import { parseNumbered, parseSettings, parseSlots, parseStatus, parseThemes, PRESETS } from "../ble/fwProto";
import { OpenStompLink, type LinkStatus } from "../ble/link";
import { hasWebMidi, WebMidiTransport, type MidiPortInfo } from "../ble/webMidi";

export type FwTab = "sound" | "eq" | "presets" | "tuner" | "looper" | "drums" | "mixer" | "settings" | "console";

export interface ConsoleEntry {
  ts: string;
  sent: boolean;
  text: string;
}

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
  version: string | null;
  error: string | null;
  activeTab: FwTab;
  selectedBlock: string;
  consoleLog: ConsoleEntry[];
  dirty: boolean;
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
  version: null,
  error: null,
  activeTab: "sound",
  selectedBlock: "amp",
  consoleLog: [],
  dirty: false,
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

function pushConsole(sent: boolean, text: string) {
  const now = new Date();
  const ts = now.toTimeString().slice(0, 8);
  const next = [...state.consoleLog, { ts, sent, text }];
  if (next.length > 120) next.splice(0, next.length - 120);
  updateState({ consoleLog: next });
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
    pushConsole(false, line);
    const set = parseSettings(line);
    if (set) {
      updateState({ settings: set.values, unsaved: set.unsaved });
      return;
    }
    const th = parseThemes(line);
    if (th) {
      updateState({ themes: th });
      return;
    }
    if (line.includes("build ") || /^\d+\.\d+\.\d+/.test(line)) {
      updateState({ version: line.trim() });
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

export function clearConsole() {
  updateState({ consoleLog: [] });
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
    const vLines = await link.sendCommand("version");
    const v = vLines.find((l) => !l.startsWith("ok") && !l.startsWith("err"));
    if (v) updateState({ version: v.trim() });
  } catch {
    // older firmware
  }
  try {
    const pLines = await link.sendCommand("presets");
    updateState({ presets: parseNumbered(pLines, PRESETS) });
  } catch {
    // ignore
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
  try {
    await link.sendCommand("themes");
  } catch {
    // ignore
  }
}

/** Optimistically update statusFields and send a coalesced `set` command. */
export function setParam(key: string, value: number | string) {
  const valStr = typeof value === "number" ? value.toFixed(3) : value;
  statusFields = { ...statusFields, [key]: valStr };
  updateState({ dirty: true });
  pushConsole(true, `set ${key} ${valStr}`);
  void link.sendCommand(`set ${key} ${valStr}`, `set:${key}`).catch((err) => {
    updateState({ error: err instanceof Error ? err.message : String(err) });
  });
}

export function sendCommand(line: string) {
  pushConsole(true, line);
  return link.sendCommand(line).catch((err) => {
    updateState({ error: err instanceof Error ? err.message : String(err) });
    return [] as string[];
  });
}

export function loadPreset(preset: number) {
  statusFields = { ...statusFields, preset: String(preset) };
  updateState({ dirty: false });
  void sendCommand(`load ${preset}`);
}

export function savePreset(preset: number, name: string) {
  const clean = name.trim().replace(/\s+/g, "_").slice(0, 23);
  const next = [...state.presets];
  next[preset - 1] = clean || `Preset_${preset}`;
  updateState({ presets: next, dirty: false });
  void sendCommand(`save ${preset} ${clean}`);
}

export function renamePreset(preset: number, name: string) {
  const clean = name.trim().replace(/\s+/g, "_").slice(0, 23);
  if (!clean) return;
  const next = [...state.presets];
  next[preset - 1] = clean;
  updateState({ presets: next });
  void sendCommand(`rename ${preset} ${clean}`);
}

export function deletePreset(preset: number) {
  const next = [...state.presets];
  next[preset - 1] = null;
  updateState({ presets: next });
  void sendCommand(`del ${preset}`);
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

export function sendUi(action: string) {
  void sendCommand(`ui ${action}`);
}

export function chainAction(action: "free" | "fixed" | "clear") {
  void sendCommand(`chain ${action}`);
}

export function num(fields: Record<string, string>, key: string, fallback = 0): number {
  const v = Number.parseFloat(fields[key] ?? "");
  return Number.isFinite(v) ? v : fallback;
}
