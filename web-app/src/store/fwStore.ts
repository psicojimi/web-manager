import { useSyncExternalStore } from "react";
import { logDebug } from "../ble/debugLog";
import { hasWebBluetooth, WebBluetoothTransport } from "../ble/webBluetooth";
import {
  parseLoopWave,
  parseNumbered,
  parseSettings,
  parseSlots,
  parseStatus,
  parseThemes,
  PRESETS,
} from "../ble/fwProto";
import { OpenStompLink, type LinkStatus } from "../ble/link";
import { hasWebMidi, WebMidiTransport, type LinkTransport, type MidiPortInfo } from "../ble/webMidi";
import { encode, INSTANCES, type InstId } from "../fw/fwParams";
import {
  parseFxInfo,
  parseFxList,
  type FxListHeader,
  type FxModuleInfo,
} from "../fw/fwFx";

export type FwTab =
  | "sound"
  | "presets"
  | "tuner"
  | "looper"
  | "drums"
  | "mixer"
  | "settings";

export type SettingsSection = number | "look" | "remote" | "device" | "console";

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
  webBluetoothSupported: boolean;
  transportKind: "webmidi" | "webbluetooth";
  connected: boolean;
  presets: (string | null)[];
  namSlots: (string | null)[];
  irSlots: (string | null)[];
  fxModules: FxModuleInfo[];
  fxStore: FxListHeader | null;
  fxLoaded: boolean;
  settings: Record<string, number>;
  unsaved: string[];
  themes: string[];
  loopWave: number[];
  version: string | null;
  error: string | null;
  activeTab: FwTab;
  selectedBlock: InstId;
  /** The Settings page's open section: a group's index, or a page of the app's own; null: the list (phones). */
  settingsSection: SettingsSection | null;
  consoleLog: ConsoleEntry[];
  dirty: boolean;
  browsing: boolean;
}

const INITIAL_STATE: WebFwState = {
  linkStatus: "disconnected",
  linkDetail: null,
  portName: null,
  ports: [],
  webMidiSupported: hasWebMidi(),
  webBluetoothSupported: hasWebBluetooth(),
  transportKind: "webmidi",
  connected: false,
  presets: new Array(PRESETS).fill(null),
  namSlots: [],
  irSlots: [],
  fxModules: [],
  fxStore: null,
  fxLoaded: false,
  settings: {},
  unsaved: [],
  themes: [],
  loopWave: [],
  version: null,
  error: null,
  activeTab: "sound",
  selectedBlock: "amp",
  settingsSection: null,
  consoleLog: [],
  dirty: false,
  browsing: false,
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
  const ts = new Date().toTimeString().slice(0, 8);
  const next = [...state.consoleLog, { ts, sent, text }];
  if (next.length > 160) next.splice(0, next.length - 160);
  updateState({ consoleLog: next });
}

const midiTransport = new WebMidiTransport();
const btTransport = new WebBluetoothTransport();

const linkCallbacks = {
  onStatusChange: (linkStatus: LinkStatus, detail?: string) => {
    updateState({
      linkStatus,
      linkDetail: detail ?? null,
      connected: linkStatus === "connected",
      portName:
        linkStatus === "connected" || linkStatus === "syncing"
          ? (detail ?? state.portName)
          : state.portName,
    });
    if (linkStatus === "connected") {
      void refreshAll();
    }
  },
  onLine: (line: string) => {
    const parsed = parseStatus(line);
    if (parsed) {
      statusFields = { ...statusFields, ...parsed };
      notify();
      return;
    }
    const wave = parseLoopWave(line);
    if (wave) {
      updateState({ loopWave: wave });
      return;
    }
    pushConsole(false, line);
    const set = parseSettings(line);
    if (set) {
      updateState({ settings: { ...state.settings, ...set.values }, unsaved: set.unsaved });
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
  onError: (error: string) => {
    logDebug("ERR", error);
    updateState({ error });
  },
  onDebug: (msg: string) => {
    logDebug("BLE", msg);
    pushConsole(false, `[BLE] ${msg}`);
  },
};

let activeTransport: LinkTransport = midiTransport;
let link = new OpenStompLink(activeTransport, linkCallbacks);

function useTransport(next: LinkTransport) {
  if (activeTransport !== next) {
    link.disconnect();
    activeTransport = next;
    link = new OpenStompLink(activeTransport, linkCallbacks);
    updateState({ transportKind: next.kind === "webbluetooth" ? "webbluetooth" : "webmidi" });
  }
}

export function useFwStore<T>(selector: (s: WebFwState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

export function useFwStatus(): Record<string, string> {
  return useSyncExternalStore(subscribe, () => statusFields);
}

let tunerByPage = false;

/** Opening the Tuner page starts the tuner; leaving it stops it again, unless it was already on. */
export function setTab(activeTab: FwTab) {
  if (activeTab === state.activeTab) return;
  if (activeTab === "tuner" && state.connected && statusFields.tuner !== "1") {
    setTuner(true);
    tunerByPage = true;
  } else if (state.activeTab === "tuner" && tunerByPage) {
    if (state.connected && statusFields.tuner === "1") setTuner(false);
    tunerByPage = false;
  }
  updateState({ activeTab });
}

export function setSelectedBlock(selectedBlock: InstId) {
  updateState({ selectedBlock });
}

export function setSettingsSection(settingsSection: SettingsSection | null) {
  updateState({ settingsSection });
}

/** Look around the app without a pedal. */
export function setBrowsing(browsing: boolean) {
  updateState({ browsing });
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
    const ports = await midiTransport.listPorts();
    updateState({ ports, error: null });
    return ports;
  } catch (err) {
    updateState({ error: err instanceof Error ? err.message : String(err) });
    return [];
  }
}

export async function connectPedal(portId?: string): Promise<void> {
  updateState({ error: null });
  useTransport(midiTransport);
  try {
    await link.connect(portId);
  } catch (err) {
    updateState({ error: err instanceof Error ? err.message : String(err) });
  }
}

export async function connectBluetooth(): Promise<void> {
  updateState({ error: null });
  useTransport(btTransport);
  try {
    await link.connect();
  } catch (err) {
    updateState({ error: err instanceof Error ? err.message : String(err) });
  }
}

export function disconnectPedal(): void {
  link.disconnect();
}

async function refreshPresets(): Promise<void> {
  try {
    const lines = await link.sendCommand("presets");
    updateState({ presets: parseNumbered(lines, PRESETS) });
  } catch {
    // ignore
  }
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
  await refreshPresets();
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
  await readModules();
}

const FX_CACHE_PREFIX = "os-web-fx-cache-v3:";

async function readModules(): Promise<void> {
  if (link.getStatus() !== "connected") return;
  let header: FxListHeader | null = null;
  try {
    const lines = await link.sendCommand(
      "fxlist",
      undefined,
      (l) => parseFxList(l) != null || l.startsWith("ok") || l.startsWith("err") || l.startsWith("?")
    );
    for (const l of lines) {
      if (l.startsWith("?")) {
        updateState({ fxLoaded: true });
        return; // older firmware
      }
      const parsed = parseFxList(l);
      if (parsed) {
        header = parsed;
        break;
      }
    }
  } catch (err) {
    logDebug("FX", `fxlist failed: ${err instanceof Error ? err.message : String(err)}`);
    updateState({ fxLoaded: true });
    return;
  }
  if (!header) {
    updateState({ fxLoaded: true });
    return;
  }

  if (header.sum) {
    try {
      const cached = localStorage.getItem(FX_CACHE_PREFIX + header.sum);
      if (cached) {
        const parsed = JSON.parse(cached) as FxModuleInfo[];
        if (Array.isArray(parsed) && parsed.length === header.count) {
          logDebug("FX", `loaded ${parsed.length} modules from cache (sum=${header.sum})`);
          updateState({ fxModules: parsed, fxStore: header, fxLoaded: true });
          return;
        }
      }
    } catch {
      // ignore corrupted cache
    }
  }

  const count = Math.min(header.count, 256);
  const list: FxModuleInfo[] = [];
  for (let i = 0; i < count; i++) {
    let mod: FxModuleInfo | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const lines = await link.sendCommand(
          `fxinfo ${i}`,
          undefined,
          (l) => parseFxInfo(l, i) != null || l.startsWith("err") || l.startsWith("?")
        );
        const infoLine = lines.find((l) => l.trim().startsWith("fxinfo "));
        if (infoLine) {
          mod = parseFxInfo(infoLine, i);
          if (mod) break;
        }
      } catch (err) {
        logDebug("FX", `fxinfo ${i} try ${attempt + 1} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (!mod) break;
    list.push(mod);
  }
  logDebug("FX", `loaded ${list.length}/${count} modules from pedal`);
  if (list.length === count) {
    updateState({ fxModules: list, fxStore: header, fxLoaded: true });
    if (header.sum) {
      try {
        localStorage.setItem(FX_CACHE_PREFIX + header.sum, JSON.stringify(list));
      } catch {
        // ignore storage quota errors
      }
    }
  } else {
    updateState({ fxModules: list.length > 0 ? list : state.fxModules, fxStore: header, fxLoaded: true });
  }
}

export function sendCommand(line: string) {
  pushConsole(true, line);
  return link.sendCommand(line).catch((err) => {
    updateState({ error: err instanceof Error ? err.message : String(err) });
    return [] as string[];
  });
}

/** Set a preset parameter or global setting using exact single-precision encoding (`fwParams.encode`). */
export function fwSet(key: string, value: number) {
  const enc = encode(value);
  statusFields = { ...statusFields, [key]: enc };
  if (key in state.settings) {
    updateState({
      settings: { ...state.settings, [key]: value },
      unsaved: state.unsaved.includes(key) ? state.unsaved : [...state.unsaved, key],
    });
  } else {
    updateState({ dirty: true });
  }
  pushConsole(true, `${key} ${enc}`);
  void link.sendCommand(`${key} ${enc}`, `set:${key}`).catch((err) => {
    updateState({ error: err instanceof Error ? err.message : String(err) });
  });
}

export function loadPreset(preset: number) {
  statusFields = { ...statusFields, preset: String(preset) };
  updateState({ dirty: false });
  void sendCommand(`preset ${preset}`);
}

export function savePreset(preset: number, name: string) {
  const clean = name.trim().replace(/\s+/g, "_").slice(0, 23);
  const next = [...state.presets];
  next[preset - 1] = clean || `Preset_${preset}`;
  updateState({ presets: next, dirty: false });
  void sendCommand(clean ? `preset_save ${preset} ${clean}` : `preset_save ${preset}`);
}

export function renamePreset(preset: number, name: string) {
  const clean = name.trim().replace(/\s+/g, "_").slice(0, 23);
  if (!clean) return;
  const next = [...state.presets];
  next[preset - 1] = clean;
  updateState({ presets: next });
  void sendCommand(`preset_name ${preset} ${clean}`);
}

export function deletePreset(preset: number) {
  const next = [...state.presets];
  next[preset - 1] = null;
  updateState({ presets: next });
  void sendCommand(`preset_delete ${preset}`);
}

export function newPreset(preset: number, free: boolean) {
  void sendCommand(`preset_new ${preset} ${free ? "free" : "fixed"}`).then(refreshPresets);
}

export function setScene(scene: number) {
  statusFields = { ...statusFields, scene: String(scene) };
  notify();
  void sendCommand(`scene ${scene}`);
}

export function sendLoopAction(action: string) {
  void sendCommand(`loop ${action}`);
}

export function requestLoopWave() {
  void sendCommand("loop wave");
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

export function setChainOrder(order: InstId[]) {
  void sendCommand(`chain ${order.join(",")}`);
}

/** A preset's name as people write it: the pedal stores spaces as underscores. */
export const presetTitle = (name: string) => name.replace(/_/g, " ");

export function num(fields: Record<string, string>, key: string): number | null {
  const t = fields[key];
  if (t == null) return null;
  const v = Number.parseFloat(t);
  return Number.isFinite(v) ? v : null;
}

export function isFreeChain(fields: Record<string, string>): boolean {
  return (num(fields, "chain_free") ?? 0) > 0.5;
}

export function chainOrder(fields: Record<string, string>): InstId[] {
  const free = isFreeChain(fields);
  return INSTANCES.map((id, i) => ({
    id,
    i,
    pos: num(fields, `pos_${id}`) ?? (i < 8 ? i : -1),
  }))
    .filter((x) => (free || x.id === "wah" ? x.pos >= -0.5 : x.i < 8))
    .sort((a, b) => a.pos - b.pos || a.i - b.i)
    .map((x) => x.id);
}

export function chainRows(
  fields: Record<string, string>,
  order: InstId[]
): Partial<Record<InstId, 0 | 1 | 2>> {
  const out: Partial<Record<InstId, 0 | 1 | 2>> = {};
  if (!order.includes("split")) return out;
  for (const id of order) {
    const r = Math.round(num(fields, `row_${id}`) ?? 0);
    if (id !== "split" && (r === 1 || r === 2)) out[id] = r;
  }
  return out;
}
