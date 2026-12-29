import { applyDesc, BASELINE_ITEMS, readDesc } from "../fw/desc";
import { useEffect, useSyncExternalStore } from "react";
import { logDebug } from "../ble/debugLog";
import { hasWebBluetooth, WebBluetoothTransport } from "../ble/webBluetooth";
import {
  parseLoopWave,
  parseNote,
  parseNumbered,
  parseSettings,
  parseSlots,
  parseStatus,
  parseThemes,
  PRESETS,
} from "../ble/fwProto";
import { findSlot, hasFolders, parseFolders, type Folder, freeSlot } from "../fw/folders";
import { OpenStompLink, type LinkStatus } from "../ble/link";
import { hasWebSerial, WebSerialTransport } from "../ble/webSerial";
import { hasWebMidi, WebMidiTransport, type LinkTransport, type MidiPortInfo } from "../ble/webMidi";
import { isFreeChain, num } from "../fw/fwChain";
import { encode, INSTANCES, type InstId } from "../fw/fwParams";
import { chainValues, presetValues, soundPlan, valuesWith, type Values } from "../fw/soundPlan";
import {
  parseFxInfo,
  parseFxList,
  type FxListHeader,
  type FxModuleInfo,
} from "../fw/fwFx";
import { changedRuns, parseBands, parseSums, type ScreenNote } from "../fw/fwScreen";
import { keepList, keptLists, nextStep, usableList } from "../fw/fwFxCache";
import { recheckSkins, resetSkinChecks, skinsAre } from "../fw/fwSkin";
import { AWAY, EngineLink, inEngine, type EngineState } from "../engine/engineLink";

export type FwTab =
  | "sound"
  | "presets"
  | "tuner"
  | "looper"
  | "drums"
  | "mixer"
  | "screen"
  | "settings"
  // (the Mac's only)
  | "library";

export type SettingsSection = number | "look" | "remote" | "device" | "memory" | "console" | "firmware" | "colours" | "bridge";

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
  webSerialSupported: boolean;
  transportKind: LinkTransport["kind"];
  connected: boolean;
  presets: (string | null)[];
  /** Firmware build 193: the preset folders; null: a pedal without them. */
  folders: Folder[] | null;
  namSlots: (string | null)[];
  irSlots: (string | null)[];
  fxModules: FxModuleInfo[];
  fxStore: FxListHeader | null;
  fxLoaded: boolean;
  settings: Record<string, number>;
  unsaved: string[];
  themes: string[];
  /** +1 when the pedal's description changed the tables (fw/desc.ts). */
  descRev: number;
  /** Firmware with `desc` also has `preset_move`. */
  canMovePresets: boolean;
  loopWave: number[];
  version: string | null;
  error: string | null;
  activeTab: FwTab;
  selectedBlock: InstId;
  /** Phones: the selected block's controls take the whole screen. */
  blockOpen: boolean;
  /** The page for playing takes the whole window. */
  live: boolean;
  /** The Settings page's open section: a group's index, or a page of the app's own; null: the list (phones). */
  settingsSection: SettingsSection | null;
  consoleLog: ConsoleEntry[];
  dirty: boolean;
  browsing: boolean;
  /** Changes that can be undone. */
  undoable: number;
  /** The saved sound plays, and the one with the changes waits. */
  comparing: boolean;
  /** The saved sound is known. */
  comparable: boolean;
  /** What waits for the person to say what happens to the unsaved changes. */
  leaving: (() => void) | null;
}

const INITIAL_STATE: WebFwState = {
  linkStatus: "disconnected",
  linkDetail: null,
  portName: null,
  ports: [],
  webMidiSupported: hasWebMidi(),
  webBluetoothSupported: inEngine || hasWebBluetooth(),
  webSerialSupported: hasWebSerial(),
  transportKind: inEngine ? "webbluetooth" : "webmidi",
  connected: false,
  presets: new Array(PRESETS).fill(null),
  folders: null,
  namSlots: [],
  irSlots: [],
  fxModules: [],
  fxStore: null,
  fxLoaded: false,
  settings: {},
  unsaved: [],
  themes: [],
  descRev: 0,
  canMovePresets: false,
  loopWave: [],
  version: null,
  error: null,
  activeTab: "sound",
  selectedBlock: "amp",
  blockOpen: false,
  live: false,
  settingsSection: null,
  consoleLog: [],
  dirty: false,
  browsing: false,
  undoable: 0,
  comparing: false,
  comparable: false,
  leaving: null,
};

/** The pedal's lists as they were last read: on screen at once, until they have been read again. */
const LISTS_KEY = "os-web-lists";
const LISTS = ["presets", "folders", "namSlots", "irSlots", "settings", "themes", "version"] as const;

function keptState(): Partial<WebFwState> {
  try {
    const kept = JSON.parse(localStorage.getItem(LISTS_KEY) ?? "null");
    const names = (v: unknown) => Array.isArray(v) && v.every((x) => x === null || typeof x === "string");
    if (!names(kept?.presets) || (kept.presets.length !== PRESETS && kept.presets.length !== 300) || !names(kept.namSlots) || !names(kept.irSlots) || !names(kept.themes)) return {};
    const { settings, version } = kept;
    if (typeof settings !== "object" || !settings || !Object.values(settings).every(Number.isFinite)) return {};
    const folders = Array.isArray(kept.folders) && kept.folders.every((f: Folder) => typeof f?.name === "string" && Array.isArray(f.places)) ? kept.folders : null;
    return { folders, presets: kept.presets, namSlots: kept.namSlots, irSlots: kept.irSlots, themes: kept.themes, settings, version: typeof version === "string" ? version : null };
  } catch {
    return {};
  }
}

function keepState() {
  try {
    localStorage.setItem(LISTS_KEY, JSON.stringify(Object.fromEntries(LISTS.map((k) => [k, state[k]]))));
  } catch {
    // no room, or storage is off: they are read again next time
  }
}

let state: WebFwState = { ...INITIAL_STATE, ...keptState() };
let statusFields: Record<string, string> = {};
/** The same without news in the meters and counters: a new object only when something else changed. */
let steadyFields = statusFields;
/** What the pedal reports all the time (main.c ble_live_keys and ble_slow_keys, the ones with a use here). */
const LIVE = new Set(["t", "full", "dsp", "lv", "lvb", "in", "in4", "exp", "pd", "knob", "bat", "loop_pos_ms", "max", "late", "rate", "enc", "bat_now", "bat_mv", "bat_adc", "bat_raw", "bat_mvf"]);
const LIVE_PREFIX = /^(ovl|ble_|midi_[rt]x|ua_|lcd_|px_|draw_|ui_ms|pass_ms|dma_ms|cpu_send)/;
const isLive = (key: string) => LIVE.has(key) || LIVE_PREFIX.test(key);
/** The same, only as the pedal reported them: `statusFields` shows a change before the pedal has it. */
let reported: Record<string, string> = {};
const listeners = new Set<() => void>();
const notify = () => {
  if (steadyFields !== statusFields) {
    for (const k in statusFields) {
      if (statusFields[k] !== steadyFields[k] && !isLive(k)) {
        steadyFields = statusFields;
        break;
      }
    }
  }
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function updateState(patch: Partial<WebFwState>) {
  state = { ...state, ...patch };
  notify();
}

/**
 * Values set here and still on their way to the pedal. What it reports meanwhile is older than what the person sees,
 * so it waits until the pedal has replied and had time to report the new value.
 */
const holds = new Map<string, { replied: boolean; late?: string }>();
/** The single app, the pedal being found again: nothing is sent, and nothing shown as if it were. It says so. */
function away(): boolean {
  if (!engine || !["connecting", "reconnecting"].includes(engine.getStatus())) return false;
  if (state.error !== AWAY) updateState({ error: AWAY });
  return true;
}

/** From the reply on: the pedal reports a change within 200 ms, and the line takes its time over the air. */
const SETTLE_MS = 700;

function hold(key: string, value: string, sent: Promise<unknown> | undefined) {
  if (away()) return;
  statusFields = { ...statusFields, [key]: value };
  const h: { replied: boolean; late?: string } = { replied: false };
  holds.set(key, h);
  void Promise.resolve(sent).then(() => {
    h.replied = true;
    setTimeout(() => {
      if (holds.get(key) !== h) return;
      holds.delete(key);
      // (the single app gets only what changes: a change the pedal didn't take is never reported again, and one
      // reported before the reply was not kept here. What it last said counts.)
      const said = h.late ?? (engine ? reported[key] : undefined);
      if (said == null || said === statusFields[key]) return;
      statusFields = { ...statusFields, [key]: said };
      notify();
    }, SETTLE_MS);
  });
}

/** A change to the sound: what each value was before it. */
interface Change {
  at: number;
  before: Values;
}
let changes: Change[] = [];
/** One turn of a knob is one change, and so is a preset of the EQ. */
const SAME_TURN_MS = 700;
const SAME_TAP_MS = 30;

function noteChange(key: string) {
  const before = valuesWith(key, presetValues(statusFields));
  if (!before.has(key)) return;
  const at = Date.now();
  const last = changes.at(-1);
  if (last && at - last.at < (last.before.has(key) ? SAME_TURN_MS : SAME_TAP_MS)) {
    last.at = at;
    before.forEach((v, k) => last.before.has(k) || last.before.set(k, v));
  } else {
    changes = [...changes.slice(-49), { at, before }];
  }
}

/** Before an edit of the chain: moving, adding or taking out blocks, or another kind of chain. */
export function noteChainChange() {
  endCompare();
  changes = [...changes.slice(-49), { at: 0, before: chainValues(presetValues(statusFields)) }];
  updateState({ undoable: changes.length, dirty: true });
}

/** Several edits that Undo takes back in one press. */
export function asOneChange(edit: () => void) {
  const last = changes.at(-1);
  edit();
  const [first, ...rest] = changes.slice(last ? changes.lastIndexOf(last) + 1 : 0);
  if (!first || !rest.length) return;
  rest.forEach((c) => c.before.forEach((v, k) => first.before.has(k) || first.before.set(k, v)));
  first.at = 0;
  changes = changes.slice(0, changes.length - rest.length);
  updateState({ undoable: changes.length });
}

/** Takes the pedal from the sound it has to these values. */
function goTo(want: Values) {
  for (const step of soundPlan(presetValues(statusFields), want)) {
    // (one by one, in this order: a type before its knobs)
    if ("key" in step) hold(step.key, encode(step.value), sendCommand(`${step.key} ${encode(step.value)}`));
    else if (step.chain === "free" || step.chain === "fixed") hold("chain_free", step.chain === "free" ? "1" : "0", sendCommand(`chain ${step.chain}`));
    else setChainOrder(step.chain === "empty" ? [] : (step.chain.split(",") as InstId[]));
  }
}

export function undo() {
  if (away()) return;
  if (endCompare()) return; // (the first press: back to the changes)
  let last = changes.pop();
  // (the single app: a change the pedal didn't take has nothing to put back, and must not use up a press)
  while (engine && last && !soundPlan(presetValues(statusFields), last.before).length) last = changes.pop();
  if (!last) return void updateState({ undoable: 0 });
  goTo(last.before);
  updateState({ undoable: changes.length, dirty: true });
}

/** The preset's scenes as the pedal has them saved: what they were whenever it said that nothing is edited. */
let saved = new Map<string, Values>();
/** The sound with the changes, while the saved one plays. */
let edits: Values | null = null;
let savedOf: string | undefined;

function noteSaved() {
  const { preset, scene, edited } = reported;
  if (edited !== "0" || edits || holds.size || !preset) return;
  saved.set(scene ?? "1", presetValues(reported));
}

function noteComparable() {
  const comparable = edits != null || saved.has(statusFields.scene ?? "1");
  if (comparable !== state.comparable) state = { ...state, comparable };
}

/** A / B: the saved sound, and back to the one with the changes. */
export function toggleCompare() {
  if (away()) return;
  if (endCompare()) return;
  const was = saved.get(statusFields.scene ?? "1");
  if (!was) return;
  const now = presetValues(statusFields);
  goTo(was);
  edits = now;
  updateState({ comparing: true, comparable: true });
}

/** Back to the changes, if the saved sound plays. */
function endCompare(): boolean {
  if (!edits) return false;
  const want = edits;
  edits = null;
  goTo(want);
  updateState({ comparing: false, dirty: true });
  return true;
}

function clearUndo() {
  changes = [];
  if (state.undoable) updateState({ undoable: 0 });
}

/** Another preset or scene: the values on their way were for the last one. */
function forgetEdits() {
  holds.clear();
  edits = null;
  if (state.comparing) updateState({ comparing: false });
  clearUndo();
}

function pushConsole(sent: boolean, text: string) {
  const ts = new Date().toTimeString().slice(0, 8);
  const next = [...state.consoleLog, { ts, sent, text }];
  if (next.length > 160) next.splice(0, next.length - 160);
  updateState({ consoleLog: next });
}

const midiTransport = new WebMidiTransport();
const btTransport = new WebBluetoothTransport();
const usbTransport = new WebSerialTransport();

/** A status line's fields: what the pedal reports now. */
function takeStatus(parsed: Record<string, string>) {
  // (not on the first line: an old message)
  if (parsed.note && reported.t && parsed.note !== reported.note) updateState({ error: parseNote(parsed.note) });
  reported = { ...reported, ...parsed };
  if (["preset", "scene"].some((k) => parsed[k] != null && statusFields[k] != null && !holds.has(k) && parsed[k] !== statusFields[k])) forgetEdits();
  if (parsed.preset != null && parsed.preset !== savedOf) {
    saved = new Map();
    savedOf = parsed.preset;
  }
  noteSaved();
  const shown = { ...statusFields };
  for (const k in parsed) {
    const h = holds.get(k);
    if (!h) shown[k] = parsed[k];
    else if (h.replied) h.late = parsed[k];
  }
  statusFields = shown;
  noteComparable();
  notify();
}

/** The lists as the engine read them. */
function takeLists({ folders, version, transport, ...lists }: Partial<EngineState>) {
  const { settings } = lists;
  updateState({
    ...lists,
    // (a setting on its way to the pedal keeps what the person set)
    ...(settings && { settings: Object.fromEntries(Object.entries(settings).map(([k, v]) => [k, holds.has(k) ? (state.settings[k] ?? v) : v])) }),
    ...(folders && { folders: folders.length ? folders : null }),
    ...(version != null && { version: version.replace(/ model=.*/, "").trim() }),
    // (what needs the cable, the screen above all, shows with it)
    ...(transport && { transportKind: transport === "usb" ? ("webserial" as const) : ("webbluetooth" as const) }),
  });
  keepState();
}

const linkCallbacks = {
  onStatusChange: (linkStatus: LinkStatus, detail?: string) => {
    if (linkStatus !== "connected") resetSkinChecks();
    updateState({
      linkStatus,
      linkDetail: detail ?? null,
      connected: linkStatus === "connected",
      portName:
        linkStatus === "connected" || linkStatus === "syncing"
          ? (detail ?? state.portName)
          : state.portName,
    });
    if (linkStatus === "connecting") {
      reported = {};
      forgetEdits();
      const modules = state.fxModules.length ? null : usableList(keptLists());
      if (modules) updateState({ fxModules: parseAll(modules) });
    }
    if (linkStatus === "connected") {
      void refreshAll(inEngine); // (the engine reads the lists itself)
    }
  },
  onLine: (line: string) => {
    const parsed = parseStatus(line);
    if (parsed) return takeStatus(parsed);
    const wave = parseLoopWave(line);
    if (wave) {
      updateState({ loopWave: wave });
      return;
    }
    if (/^(fb|fbsum|flashread) /.test(line)) return; // (many, and only for who asked)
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
      updateState({ version: line.replace(/^ok version /, "").replace(/ model=.*/, "").trim() });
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
/** In the single app the engine has the pedal. */
const engine = inEngine ? new EngineLink({ ...linkCallbacks, onStatus: takeStatus, onLists: takeLists, onModules: () => void rereadModules(), onProblem: (error) => updateState({ error }) }) : null;
let link: OpenStompLink | EngineLink = engine ?? new OpenStompLink(activeTransport, linkCallbacks);

function useTransport(next: LinkTransport) {
  if (!engine && activeTransport !== next) {
    link.disconnect();
    activeTransport = next;
    link = new OpenStompLink(activeTransport, linkCallbacks);
    updateState({ transportKind: next.kind });
  }
}

export const getFwState = () => state;

export function useFwStore<T>(selector: (s: WebFwState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

/** The status line's level meters, which the pedal can leave out while none is shown. */
const METER_FIELDS = new Set(["lv", "lvb", "in", "in4"]);

/** The status line's fields. The meters and counters in it may be old: read those with `useFwField`. */
export function useFwStatus(): Record<string, string> {
  return useSyncExternalStore(subscribe, () => steadyFields);
}

/** The same, outside React. */
export const fieldNow = (key: string): string | undefined => statusFields[key];

/** One field of the status line, always as it is now. */
export function useFwField(key: string): string | undefined {
  useEffect(() => (engine && METER_FIELDS.has(key) ? engine.watchMeters() : undefined), [key]);
  return useSyncExternalStore(subscribe, () => statusFields[key]);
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
  updateState({ activeTab, blockOpen: false });
}

export function setSelectedBlock(selectedBlock: InstId) {
  updateState({ selectedBlock });
}

export function setBlockOpen(blockOpen: boolean) {
  updateState({ blockOpen });
}

export function setLive(live: boolean) {
  updateState({ live });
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

export const connectBluetooth = () => connectWith(btTransport);
export const connectUsb = () => connectWith(usbTransport);

async function connectWith(transport: LinkTransport): Promise<void> {
  updateState({ error: null });
  useTransport(transport);
  try {
    await link.connect();
  } catch (err) {
    updateState({ error: err instanceof Error ? err.message : String(err) });
  }
}

if (typeof document !== "undefined")
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") link.retryNow();
  });

export function disconnectPedal(): void {
  link.disconnect();
}

/** Reads a list: what the person does meanwhile goes to the pedal first. */
const readCommand = (line: string, matchEnd?: (line: string) => boolean) => link.sendCommand(line, undefined, matchEnd, true);

export async function refreshPresets(): Promise<void> {
  try {
    const lines = await readCommand("presets");
    updateState({ presets: parseSlots(lines) });
  } catch {
    // ignore
  }
  await refreshFolders();
}

const foldersEnd = (l: string) => l.startsWith("ok folders") || l.startsWith("err") || l.startsWith("?");

export async function refreshFolders(): Promise<void> {
  // (a pedal before them isn't asked: it would only answer with its help)
  if (!hasFolders(state.version)) return void (state.folders && updateState({ folders: null }));
  try {
    updateState({ folders: parseFolders(await readCommand("folders", foldersEnd)) });
  } catch {
    // ignore
  }
}

/**
 * The single app, after the pedal refused or didn't answer a change already on screen: the old name goes back in its
 * place (no other: what was done since stays), and the lists are read again, behind what is still to be sent.
 */
function takeBack(slot: number, name: string | null, err: unknown) {
  const presets = [...state.presets];
  presets[slot - 1] = name;
  updateState({ presets, error: err instanceof Error ? err.message : String(err) });
  void refreshPresets();
}

/** What the pedal refuses is thrown: in the single app it is said on screen, and the list read again. */
const orSay = (sent: Promise<string[]>) =>
  engine ? sent.catch((err) => [err instanceof Error && err.message.startsWith("err") ? err.message : `err ${err instanceof Error ? err.message : String(err)}`]) : sent;

async function folderCommand(line: string, verb: string): Promise<boolean> {
  const lines = await orSay(askPedal(line, (l) => l.startsWith(`ok ${verb}`) || l.startsWith("err")));
  const bad = lines.find((l) => l.startsWith("err"));
  if (bad) updateState({ error: bad });
  await refreshFolders();
  return !bad;
}

/** The preset in `slot` to a folder, at `place` (1-based; 0: the end, in General the first empty one). */
export const placePreset = (slot: number, folder: number, place = 0) => folderCommand(`preset_place ${slot} ${folder} ${place}`, "preset_place");
const folderName = (name: string) => pedalName(name).replace(/[^\x20-\x7e]/g, "?").replace(/\s+/g, " ").trim().slice(0, 23).trimEnd();
export const newFolder = (name: string) => folderCommand(`folder_new ${folderName(name)}`, "folder_new");
export const renameFolder = (folder: number, name: string) => folderCommand(`folder_name ${folder} ${folderName(name)}`, "folder_name");
export const deleteFolder = (folder: number) => folderCommand(`folder_delete ${folder}`, "folder_delete");
export const moveFolder = (folder: number, to: number) => folderCommand(`folder_move ${folder} ${to}`, "folder_move");

/** The names in the pedal's NAM and IR slots, after some were saved. */
export async function readSlots(): Promise<void> {
  updateState({ namSlots: parseSlots(await askPedal("slots")), irSlots: parseSlots(await askPedal("slots ir")) });
}

let refreshes = 0;

/* The pedal's description (fw/desc.ts): the last ones kept, so it is read once a firmware. */
const DESC_KEY = "os-web-desc";

function keptDescs(): string[][] {
  try {
    const kept = JSON.parse(localStorage.getItem(DESC_KEY) ?? "[]");
    return Array.isArray(kept) && kept.every((d) => Array.isArray(d) && d.every((i) => typeof i === "string")) ? kept : [];
  } catch {
    return [];
  }
}

let shownDesc: string | null = null;
function showDesc(items: string[] | null) {
  const next = items ? items.join(" ") : null;
  if (next === shownDesc) return;
  shownDesc = next;
  applyDesc(items);
  updateState({ descRev: state.descRev + 1 });
}
// (the one last seen at once, before the pedal is connected)
applyDesc(keptDescs()[0] ?? null);
shownDesc = keptDescs()[0]?.join(" ") ?? null;

async function readPedalDesc(live: () => boolean): Promise<void> {
  if (!live()) return;
  const kept = keptDescs();
  try {
    const items = await readDesc((line, end) => readCommand(line, end), [...kept, BASELINE_ITEMS], live);
    if (!live()) return;
    showDesc(items);
    updateState({ canMovePresets: items != null });
    if (!items) return;
    const text = items.join(" ");
    localStorage.setItem(DESC_KEY, JSON.stringify([items, ...kept.filter((k) => k.join(" ") !== text)].slice(0, 3)));
  } catch (err) {
    logDebug("FX", `desc failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** A preset to another place; the ones between move one along (to an empty place: it alone goes). */
export async function movePreset(from: number, to: number): Promise<void> {
  if (from === to) return;
  const lines = await orSay(askPedal(`preset_move ${from} ${to}`, (l) => l.startsWith("ok preset_move") || l.startsWith("err")));
  const bad = lines.find((l) => l.startsWith("err"));
  if (bad) updateState({ error: bad });
  await refreshPresets();
}

export interface MemoryType {
  name: string;
  /** "B" bytes, "n" a count. */
  unit: string;
  total: number;
  /** The last one is what is free. */
  segments: { name: string; value: number }[];
}

/** `mem`: one line, "mem name,unit,total,segment:value;.. name,..", names %XX-coded. */
export async function readMemory(): Promise<MemoryType[]> {
  const lines = await askPedal("mem", (l) => l.startsWith("mem ") || l.startsWith("err") || l.startsWith("?"));
  const line = lines.find((l) => l.startsWith("mem "));
  return (line?.trim().split(" ").slice(1) ?? []).flatMap((word) => {
    const [name, unit, total, segs] = word.split(",");
    if (segs === undefined) return [];
    const segments = segs.split(";").map((s) => {
      const [label, value] = s.split(":");
      return { name: decodeURIComponent(label), value: Number(value) };
    });
    return [{ name: decodeURIComponent(name), unit, total: Number(total), segments }];
  });
}

/** Read everything from the pedal. The lists and the effects take turns, so neither waits for all of the other. */
export async function refreshAll(listsRead = false): Promise<void> {
  if (link.getStatus() !== "connected") return;
  const run = ++refreshes;
  const from = link;
  const live = () => run === refreshes && from === link && link.getStatus() === "connected";
  const read = async (command: string, use?: (lines: string[]) => void) => {
    if (!live()) return;
    try {
      const lines = await readCommand(command);
      if (live()) use?.(lines);
    } catch {
      // older firmware, or no reply: the rest is still worth reading
    }
  };
  if (!listsRead) await read("version");
  const lists = async () => {
    if (listsRead) return readPedalDesc(live);
    await refreshPresets();
    await read("settings");
    await read("slots", (l) => updateState({ namSlots: parseSlots(l) }));
    await read("slots ir", (l) => updateState({ irSlots: parseSlots(l) }));
    await read("themes");
    if (live()) keepState();
    await readPedalDesc(live);
  };
  await Promise.all([readModules(live), lists()]);
}

/** An effect was installed or deleted while connected: the page's list is read again. */
function rereadModules() {
  const from = link;
  const run = ++moduleRuns;
  recheckSkins();
  updateState({ fxLoaded: false }); // (places in the old list are no longer good)
  return readModules(() => run === moduleRuns && from === link && link.getStatus() === "connected");
}
let moduleRuns = 0;

const parseAll = (raws: (string | null)[]): FxModuleInfo[] =>
  raws.flatMap((raw, i) => {
    const m = raw && parseFxInfo(raw, i);
    return m ? [m] : [];
  });

async function readModules(live: () => boolean): Promise<void> {
  if (!live()) return;
  let header: FxListHeader | null = null;
  try {
    const lines = await readCommand(
      "fxlist",
      (l) => parseFxList(l) != null || l.startsWith("ok") || l.startsWith("err") || l.startsWith("?")
    );
    header = lines.map(parseFxList).find((h) => h != null) ?? null; // (none: older firmware)
  } catch (err) {
    logDebug("FX", `fxlist failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!live()) return;
  if (!header) {
    if (engine) skinsAre(null);
    updateState({ fxLoaded: true });
    return;
  }

  recheckSkins(); // (an effect installed again may look different)
  const { sum } = header;
  if (engine) skinsAre(sum ? `${state.version} ${sum}` : null);
  const count = Math.min(header.count, 256);
  const kept = keptLists();
  const same = kept.find((l) => l.sum === sum && l.raws.length === count);
  const raws: (string | null)[] = same ? [...same.raws] : new Array(count).fill(null);
  const old = same ? null : usableList(kept);
  // what is known shows at once; a kept list stands in until the new one is put together
  const show = (fxLoaded: boolean, list: (string | null)[] = raws) => {
    const read = parseAll(list);
    const seen = new Set(read.map((m) => m.num));
    const standIn = fxLoaded || !old ? [] : parseAll(old).filter((m) => !seen.has(m.num));
    updateState({ fxModules: [...read, ...standIn], fxStore: header, fxLoaded });
  };
  const keep = (list = raws) => {
    if (sum) keepList({ sum, raws: list });
  };

  let reads = 0;
  let failed = 0;
  for (;;) {
    const step = nextStep(raws, sum, header.storeUsed ?? 0, old);
    if ("done" in step) {
      logDebug("FX", `${count} modules, ${reads} read from the pedal (sum=${sum ?? "none"})`);
      show(true, step.done);
      keep(step.done);
      return;
    }
    show(false);
    const i = step.next;
    try {
      const lines = await readCommand(
        `fxinfo ${i}`,
        (l) => parseFxInfo(l, i) != null || l.startsWith("err") || l.startsWith("?")
      );
      raws[i] = lines.map((l) => l.trim()).find((l) => parseFxInfo(l, -1)?.index === i) ?? null;
    } catch (err) {
      logDebug("FX", `fxinfo ${i} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!live()) {
      // the next connection goes on from here
      keep();
      return;
    }
    if (raws[i]) {
      failed = 0;
      reads += 1;
      if (reads % 8 === 0) keep();
    } else if (++failed === 3) {
      logDebug("FX", `gave up at module ${i}`);
      keep();
      show(true);
      return;
    }
  }
}

/** A command whose answer matters: throws what the pedal says against it. `background`: after what the person does. */
export const askPedal = (line: string, matchEnd?: (line: string) => boolean, background = false) => link.sendCommand(line, undefined, matchEnd, background);

/** USB only: a command and its bytes. */
export const sendBytes = (line: string, data: Uint8Array) => link.sendData(line, data);

export function sendCommand(line: string) {
  if (link.getStatus() === "disconnected") return Promise.resolve([] as string[]); // looking around
  pushConsole(true, line);
  return link.sendCommand(line).catch((err) => {
    updateState({ error: err instanceof Error ? err.message : String(err) });
    return [] as string[];
  });
}

/**
 * Set a preset parameter or global setting using exact single-precision encoding (`fwParams.encode`).
 * `undoable`: Undo puts it back.
 */
export const openSlots = () => engine?.slots();

export function fwSet(key: string, value: number, undoable = true) {
  if (away()) return Promise.resolve();
  const enc = encode(value);
  if (undoable && !(key in state.settings)) {
    endCompare();
    noteChange(key);
  }
  const sent = sendValue(key, enc);
  hold(key, enc, sent);
  if (key in state.settings) {
    updateState({
      settings: { ...state.settings, [key]: value },
      unsaved: state.unsaved.includes(key) ? state.unsaved : [...state.unsaved, key],
    });
  } else {
    updateState({ dirty: true, undoable: changes.length });
  }
  return sent;
}

function sendValue(key: string, enc: string): Promise<unknown> | undefined {
  if (link.getStatus() === "disconnected") return; // looking around
  pushConsole(true, `${key} ${enc}`);
  return link.sendCommand(`${key} ${enc}`, `set:${key}`).catch((err) => {
    updateState({ error: err instanceof Error ? err.message : String(err) });
    // (the single app: a global setting is only read again when the pedal counts a change, so ask what it has)
    if (engine && key in state.settings) void readCommand("settings").catch(() => {});
  });
}

/** How long the pedal may take to report a block it switched. */
const SWITCH_MS = 2500;

/**
 * Switch a block on or off. The pedal can keep it off (its Overload Guard) and then reports nothing, as nothing
 * changed: the app goes back to what the pedal has.
 */
export async function setBlockOn(key: string, on: boolean) {
  const want = on ? "1" : "0";
  await fwSet(key, on ? 1 : 0);
  await new Promise((r) => setTimeout(r, SWITCH_MS));
  const has = reported[key];
  if (has == null || statusFields[key] !== want || Number(has) > 0.5 === on) return;
  statusFields = { ...statusFields, [key]: has };
  notify();
}

export function loadPreset(preset: number) {
  if (away()) return;
  forgetEdits();
  saved = new Map();
  const sent = sendCommand(`preset ${preset}`);
  hold("preset", String(preset), sent);
  holdUnedited(sent);
  updateState({ dirty: false });
}

/** The slot that stepping would load: the next that holds something, round the end. null: none. */
export function presetBeside(by: 1 | -1, current = Math.round(num(statusFields, "preset") ?? 1), folders = state.folders, presets = state.presets): number | null {
  // (with folders: the places of the folder of the preset in use, as the pedal's footswitches)
  const where = findSlot(folders, current);
  const list = where ? folders![where.folder].places : presets.map((_, i) => i + 1);
  const n = list.length;
  const at = where ? where.place : current - 1;
  for (let i = 1; i <= n; i++) {
    const to = list[(((at + by * i) % n) + n) % n];
    if (to && presets[to - 1]) return to;
  }
  return null;
}

/** The next preset that holds something, round the end. */
export function stepPreset(by: 1 | -1) {
  const to = presetBeside(by);
  if (to != null) return leavePreset(() => loadPreset(to));
}

/** Loaded or saved: no unsaved changes, though the pedal hasn't said so yet. */
function holdUnedited(sent: Promise<unknown>) {
  if (statusFields.edited != null) hold("edited", "0", sent);
}

/** Changes not saved in the preset: as the pedal says, or older firmware, what was changed here. */
export const isEdited = (edited: string | undefined, dirty: boolean) => (edited == null ? dirty : edited === "1");

/** Do something that loses the unsaved changes: at once if there are none, else once the person has decided. */
export function leavePreset(go: () => void) {
  const waiting = endCompare(); // (the changes: the pedal says nothing is edited)
  if (state.connected && (waiting || isEdited(statusFields.edited, state.dirty))) updateState({ leaving: go });
  else go();
}

export function closeLeaving() {
  updateState({ leaving: null });
}

/**
 * The single app: a name as the pedal will keep it (plain ASCII, each other byte a "?"), with the accents off first, so
 * that "Canción" is "Cancion" here and there, not "Canci??n" once read again.
 */
const pedalName = (name: string) => (engine ? name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e\s]/g, "?") : name);

export function savePreset(preset: number, name: string, at?: { folder: number; place: number }) {
  if (away()) return;
  endCompare();
  const clean = pedalName(name).replace(/\s+/g, " ").trim().slice(0, 23).trimEnd();
  const next = [...state.presets];
  next[preset - 1] = clean || `Preset ${preset}`;
  const line = clean ? `preset_save ${preset} ${clean}` : `preset_save ${preset}`;
  // (the single app: a save the pedal refuses leaves the name and the unsaved changes as they were)
  const was = { name: state.presets[preset - 1], dirty: state.dirty };
  let failed = false;
  const sent = engine
    ? (pushConsole(true, line), askPedal(line).catch((err) => {
        failed = true;
        holds.delete("edited");
        statusFields = { ...statusFields, edited: reported.edited };
        updateState({ dirty: was.dirty });
        takeBack(preset, was.name, err);
        return [] as string[];
      }))
    : sendCommand(line);
  holdUnedited(sent);
  updateState({ presets: next, dirty: false });
  // (the single app: in its place at once; placing it reads the folders)
  if (at && engine && state.folders) {
    updateState({ folders: withSlot(state.folders, preset, at.folder, at.place) });
    return void sent.then(() => (failed ? refreshFolders() : placePreset(preset, at.folder, at.place)));
  }
  if (at) void sent.then(refreshFolders).then(() => placePreset(preset, at.folder, at.place));
  // (saved where there was nothing: the pedal gives it a place, and in the single app no one else reads it)
  else if (engine && state.folders && was.name == null) void sent.then(refreshFolders);
}

export function renamePreset(preset: number, name: string) {
  const clean = pedalName(name).replace(/\s+/g, " ").trim().slice(0, 23).trimEnd();
  if (!clean || away()) return;
  const was = state.presets[preset - 1];
  const next = [...state.presets];
  next[preset - 1] = clean;
  updateState({ presets: next });
  const line = `preset_name ${preset} ${clean}`;
  if (!engine) return void sendCommand(line);
  pushConsole(true, line);
  askPedal(line).catch((err) => takeBack(preset, was, err));
}

export function deletePreset(preset: number) {
  if (away()) return;
  const next = [...state.presets];
  next[preset - 1] = null;
  if (engine) return void deleteNow(preset, next);
  updateState({ presets: next });
  void sendCommand(`preset_delete ${preset}`);
}

/**
 * The single app: the row goes at once, as the pedal does it (General keeps the place empty, a folder closes up), so
 * no list is read again. It comes back if the pedal says no.
 */
async function deleteNow(preset: number, presets: (string | null)[]) {
  const was = state.presets[preset - 1];
  const folders = state.folders?.map((f, i) => ({
    ...f,
    places: i === 0 ? f.places.map((s) => (s === preset ? null : s)) : f.places.filter((s) => s !== preset),
  }));
  updateState({ presets, folders: folders ?? null });
  const line = `preset_delete ${preset}`;
  pushConsole(true, line);
  try {
    await askPedal(line);
  } catch (err) {
    takeBack(preset, was, err);
  }
}

let making = false;

export async function newPreset(preset: number, free: boolean, at?: { folder: number; place: number }) {
  if (making || link.getStatus() === "disconnected") return; // (pressed again while the first one is made)
  if (away()) return;
  making = true;
  if (engine) return newNow(preset, free, at).finally(() => { making = false; });
  let slot = preset;
  const make = () => {
    const line = `preset_new ${slot} ${free ? "free" : "fixed"}`;
    pushConsole(true, line);
    return askPedal(line);
  };
  try {
    try {
      await make();
    } catch (err) {
      // (the list on screen was behind the pedal's: read it, and take a place that is empty there)
      if (!String(err).includes("not empty")) throw err;
      await refreshPresets();
      const other = freeSlot(state.presets);
      if (!other) throw err;
      slot = other;
      await make();
    }
    await refreshPresets();
    if (at) await placePreset(slot, at.folder, at.place);
  } catch (err) {
    updateState({ error: err instanceof Error ? err.message : String(err) });
  } finally {
    making = false;
  }
}

/**
 * The single app: the preset shows in its place at once, and only the folders are read after (the pedal answers with
 * its name, so the 300 of them aren't asked again). It goes again if the pedal says no.
 */
async function newNow(preset: number, free: boolean, at?: { folder: number; place: number }) {
  let slot = preset;
  let was: string | null = null;
  const named = (name: string) => {
    const presets = [...state.presets];
    presets[slot - 1] = name;
    return presets;
  };
  const show = () => {
    was = state.presets[slot - 1];
    updateState({ presets: named(`Preset ${slot}`), folders: at && state.folders ? withSlot(state.folders, slot, at.folder, at.place) : state.folders });
  };
  const make = () => {
    const line = `preset_new ${slot} ${free ? "free" : "fixed"}`;
    pushConsole(true, line);
    return askPedal(line);
  };
  let made = false;
  try {
    show();
    let lines: string[];
    try {
      lines = await make();
    } catch (err) {
      if (!String(err).includes("not empty")) throw err;
      updateState({ presets: named(was as string) });
      await refreshPresets();
      const other = freeSlot(state.presets);
      if (!other) throw err;
      slot = other;
      show();
      lines = await make();
    }
    made = true;
    const head = `ok created ${slot} `;
    const name = lines.find((l) => l.startsWith(head))?.slice(head.length).trim();
    if (name) updateState({ presets: named(name) });
    if (at) await placePreset(slot, at.folder, at.place);
    else await refreshFolders();
  } catch (err) {
    if (made) updateState({ error: err instanceof Error ? err.message : String(err) });
    else takeBack(slot, was, err);
  }
}

/** The folders with `slot` put in one, as the pedal will: `place` 1-based, 0 for the end (General: the first empty one). */
function withSlot(folders: Folder[], slot: number, folder: number, place: number): Folder[] {
  return folders.map((f, i) => {
    const places = i === 0 ? f.places.map((s) => (s === slot ? null : s)) : f.places.filter((s) => s !== slot);
    if (i !== folder) return { ...f, places };
    const at = place > 0 ? place - 1 : i === 0 ? places.indexOf(null) : places.length;
    if (at >= 0 && at < places.length && places[at] == null) places[at] = slot;
    else places.splice(at < 0 ? places.length : at, 0, slot);
    return { ...f, places };
  });
}

export function setScene(scene: number) {
  if (away()) return;
  endCompare();
  forgetEdits();
  hold("scene", String(scene), sendCommand(`scene ${scene}`));
  notify();
}

export function sendLoopAction(action: string) {
  void sendCommand(`loop ${action}`);
}

export function requestLoopWave() {
  void sendCommand("loop wave");
}

export function setDrums(on: boolean) {
  hold("drums", on ? "1" : "0", sendCommand(`drums ${on ? "on" : "off"}`));
  notify();
}

export function setTuner(on: boolean) {
  hold("tuner", on ? "1" : "0", sendCommand(`tuner ${on ? "on" : "off"}`));
  notify();
}

export function sendUi(action: string) {
  void sendCommand(`ui ${action}`);
}

/** What changed on the pedal's screen since `old`, the checksums of the last time. USB only. */
export async function readScreen(old: string[]): Promise<{ sums: string[]; bands: { band: number; pixels: Uint8Array }[]; note?: ScreenNote }> {
  const sums = (await askPedal("fbsum", (l) => l.startsWith("fbsum"), true)).map(parseSums).find((s) => s != null);
  if (!sums) throw new Error("no checksums");
  if (typeof sums === "string") return { sums: [], bands: [], note: sums };
  const bands = [];
  for (const [band, count] of changedRuns(old, sums)) {
    const lines = await askPedal(`fb ${band} ${count}`, (l) => l.startsWith("fb "), true);
    const pixels = lines.map((l) => parseBands(l, band, count)).find((p) => p != null);
    if (!pixels) throw new Error("a garbled band");
    bands.push({ band, pixels });
  }
  return { sums, bands };
}

export function chainAction(action: "free" | "fixed" | "clear") {
  if (away()) return;
  noteChainChange();
  void sendCommand(`chain ${action}`);
}

/**
 * The single app: blocks the pedal has in the chain that the app doesn't know (a newer firmware's) keep their place.
 * `chain a,b,..` takes out whatever it doesn't name.
 */
function withUnknown(order: InstId[]): string[] {
  const out: string[] = [...order];
  if (!engine || !out.length) return out;
  const unknown = Object.keys(statusFields)
    .filter((k) => k.startsWith("pos_") && !(INSTANCES as string[]).includes(k.slice(4)) && Number(statusFields[k]) >= 0)
    .sort((a, b) => Number(statusFields[a]) - Number(statusFields[b]));
  for (const k of unknown) out.splice(Number(statusFields[k]), 0, k.slice(4));
  return out;
}

export function setChainOrder(order: InstId[]) {
  const sent = sendCommand(`chain ${withUnknown(order).join(",") || "empty"}`);
  if (!isFreeChain(statusFields)) return; // (a fixed chain: the pedal places the Wah itself)
  for (const key in statusFields) {
    if (key.startsWith("pos_")) hold(key, String(order.indexOf(key.slice(4) as InstId)), sent);
  }
  notify();
}

/** Build 185: a block just added takes the first type installed, as when added on the pedal. */
export function newBlock(id: InstId) {
  if (state.canMovePresets) void sendCommand(`chain new ${id}`);
}

/** A preset's name as people write it: the pedal stores spaces as underscores. */
export const presetTitle = (name: string) => name.replace(/_/g, " ");

export { chainOrder, chainRows, isFreeChain, num } from "../fw/fwChain";
