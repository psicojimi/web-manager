// MIDI assignments: what the pedal has, learning a new one, and undo. The same file in app/src/midi and
// web-app/src/midi: what differs between the two apps is in host.tsx.

import { useSyncExternalStore } from "react";
import { ask, conflictOf, isFull, newAssign, parseCc, parseMa, parseState, planOf, sameMsg, sameTarget, type Assign, type Conflict, type Msg, type Target } from "./host";
import { inEngine } from "../engine/engineLink";
import { getFwState } from "../store/fwStore";

export interface Learn {
  to: Target;
  /** listen: waiting for the controller; taken: it moves something else already; done; none: nothing came. */
  phase: "listen" | "taken" | "done" | "none";
  /** The message moving now, and its value. */
  last: Msg | null;
  value: number;
  /** The one it settled on. */
  msg: Msg | null;
  conflict: Conflict | null;
  /** The assignment that gets the new message, keeping its range. */
  instead: Assign | null;
  problem: string | null;
}
interface MidiState {
  /** null: not known yet; false: firmware before build 179. */
  supported: boolean | null;
  list: Assign[];
  /** The controls a CC can move, by key. */
  targets: ReadonlySet<string>;
  /** Assigning several in a row: a click on a control picks it. */
  mode: boolean;
  learn: Learn | null;
  /** The control whose assignments are open. */
  sheet: Target | null;
  undoable: number;
  error: string | null;
}

const EMPTY: MidiState = { supported: null, list: [], targets: new Set(), mode: false, learn: null, sheet: null, undoable: 0, error: null };
let state = EMPTY;
const listeners = new Set<() => void>();
const set = (patch: Partial<MidiState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useMidi = <T,>(select: (s: MidiState) => T): T => useSyncExternalStore(subscribe, () => select(state));

/** What learning needs to know from the app. */
interface Context {
  /** The channel the pedal receives on (0: all), and the program change that loads the first preset. */
  rx: number;
  pcOff: number;
  nameOf: (t: Target) => string;
}
let ctx: Context = { rx: 0, pcOff: 0, nameOf: () => "" };
export const setContext = (c: Context) => {
  ctx = c;
};

/* ---- the pedal's list ---- */

/** The pedal's list as last read or sent, and the lists Undo goes back to. */
let onPedal: Assign[] = [];
let history: Assign[][] = [];
let session = 0;
let syncing: Promise<void> | null = null;
let reading = false;
let again = false;

const answers = (head: string) => (l: string) => l.startsWith(head) || l.startsWith("?") || l.startsWith("err");
const askLine = async (line: string, head: string, background = false) => (await ask(line, answers(head), background)).find((l) => l.startsWith(head)) ?? null;

async function readList(background = false): Promise<Assign[] | null> {
  const ma = parseMa((await askLine("ma", "ma n=", background)) ?? "");
  const cc = ma && parseCc((await askLine("cc list ch pd pin", "cc n=", background)) ?? "");
  return ma && cc ? [...cc, ...ma] : null;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What a CC may drive is the firmware's: the single app keeps it, one read a firmware (7 s of the start). */
async function readTargets() {
  const version = inEngine ? getFwState().version : null;
  const kept = version ? localStorage.getItem("os-cc-targets") : null;
  if (kept?.startsWith(`${version}\n`)) return kept.slice(kept.indexOf("\n") + 1);
  const line = await askLine("cc targets", "cc targets", inEngine);
  if (version && line) localStorage.setItem("os-cc-targets", `${version}\n${line}`);
  return line;
}

/** Read it again: on connecting, on a new preset, and before showing it. */
export async function refresh() {
  if (syncing) return;
  // (the single app: presets gone through fast are one read after the other, not one for each, behind what the person does)
  if (inEngine && reading) return void (again = true);
  reading = true;
  const s = session;
  try {
    const list = await readList(inEngine);
    if (s !== session || syncing || again) return;
    if (!list) return set({ supported: false });
    onPedal = list;
    set({ supported: true, list });
    if (state.targets.size === 0) {
      const line = await readTargets();
      if (s === session && line) set({ targets: new Set(line.split(/\s+/).slice(2)) });
    }
  } catch (e) {
    if (s === session && state.supported) set({ error: message(e) });
  } finally {
    reading = false;
    if (again) {
      again = false;
      void refresh();
    }
  }
}

/** Connected or not. */
export function setSession(connected: boolean) {
  session++;
  onPedal = [];
  history = [];
  set(EMPTY);
  if (connected) void refresh();
}

/** Another preset: its own assignments, and nothing to undo. */
export function presetChanged() {
  if (state.supported !== true) return;
  history = [];
  set({ undoable: 0 });
  void refresh();
}

async function sync() {
  const s = session;
  try {
    while (s === session && onPedal !== state.list) {
      const to = state.list;
      for (const line of planOf(onPedal, to)) await ask(line);
      onPedal = to;
    }
  } catch (e) {
    if (s === session) set({ error: message(e) });
  }
  // what the pedal made of it (the effect an assignment is tied to; on a problem, what it has)
  try {
    const wanted = state.list;
    const list = await readList();
    if (s === session && list && wanted === state.list) {
      onPedal = list;
      set({ list });
    }
  } catch {
    /* (said above, or the next read) */
  }
}

function change(list: Assign[], undoable = true) {
  if (undoable) {
    history = [...history.slice(-19), state.list];
  }
  set({ list, undoable: history.length, error: null });
  void run();
}
async function run() {
  if (syncing) return;
  while (onPedal !== state.list && state.supported) {
    syncing = sync();
    const wanted = state.list;
    await syncing;
    syncing = null;
    if (wanted === state.list || onPedal === state.list) break;
  }
}

export const editAssign = (was: Assign, now: Assign) => change(state.list.map((a) => (a === was ? now : a)));
export const removeAssign = (a: Assign) => change(state.list.filter((x) => x !== a));
export function undoMidi() {
  const back = history.pop();
  if (back) change(back, false);
}
export const clearMidiError = () => set({ error: null });

/* ---- learning ---- */

const POLL_MS = 180;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let turn = 0;

/** Wait for the controller: the message it sends goes to this control. */
export async function startLearn(to: Target, instead: Assign | null = null) {
  const mine = ++turn;
  const live = () => mine === turn;
  const learn = (patch: Partial<Learn>) => live() && state.learn && set({ learn: { ...state.learn, ...patch } });
  const problem = !instead && isFull(state.list, to, false) ? "The pedal's list is full: remove an assignment first." : null;
  set({ error: null, learn: { to, phase: problem ? "none" : "listen", last: null, value: 0, msg: null, conflict: null, instead, problem } });
  if (problem) return;
  try {
    await ask("ma listen");
    while (live()) {
      const st = parseState((await askLine("ma state", "ma state")) ?? "");
      if (!live()) return;
      if (st?.last) learn({ last: st.last, value: st.value });
      if (st?.got) {
        void ask("ma listen off").catch(() => {});
        if ("key" in to && st.got.kind !== "cc") return learn({ phase: "none", problem: "That sent a note or a program change. This control needs a knob, a slider or a pedal (a CC)." });
        return settle(st.got);
      }
      if (st && !st.on) return learn({ phase: "none", problem: "Nothing arrived from the controller." });
      await wait(POLL_MS);
    }
  } catch (e) {
    learn({ phase: "none", problem: message(e) });
  }
}

/** The message is known: assigned at once, unless it does something else already. */
function settle(msg: Msg) {
  const l = state.learn!;
  const conflict = conflictOf(state.list, l.to, msg, ctx.pcOff, ctx.nameOf);
  if (conflict) set({ learn: { ...l, phase: "taken", msg, conflict } });
  else place(msg, []);
}

/** Taken: `replace` takes it from the others, else it moves them all. */
export function resolveTaken(replace: boolean) {
  const l = state.learn;
  if (l?.phase === "taken") place(l.msg!, replace ? l.conflict!.others : []);
}

function place(msg: Msg, gone: Assign[]) {
  const l = state.learn!;
  const a = l.instead ? { ...newAssign(l.to, msg, ctx.rx), pre: l.instead.pre, from: l.instead.from, till: l.instead.till, held: l.instead.held, pin: l.instead.pin } : newAssign(l.to, msg, ctx.rx);
  const rest = state.list.filter((x) => x !== l.instead && !gone.includes(x) && !(x.live && sameTarget(x.to, l.to) && sameMsg(x.msg, a.msg)));
  set({ learn: { ...l, phase: "done", msg, conflict: null } });
  change([...rest, a]);
}

export function stopLearn() {
  turn++;
  if (state.learn?.phase === "listen") void ask("ma listen off").catch(() => {});
  if (state.learn) set({ learn: null });
}

/* ---- where one assigns ---- */

const isSet = (to: Target) => state.list.some((a) => sameTarget(a.to, to));

/** A control's assignments; with none yet, it waits for the controller at once. */
export function openSheet(to: Target) {
  stopLearn();
  set({ sheet: to });
  if (!isSet(to)) void startLearn(to);
  void refresh();
}
export function closeSheet() {
  stopLearn();
  set({ sheet: null });
}

export function setMode(mode: boolean) {
  stopLearn();
  set({ mode, sheet: null });
}
/** While assigning several: this control now (one that has an assignment: to change it). */
export function pick(to: Target) {
  if (isSet(to) && !(state.learn?.phase === "done" && sameTarget(state.learn.to, to))) return openSheet(to);
  stopLearn();
  void startLearn(to);
}
