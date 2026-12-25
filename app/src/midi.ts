// Firmware build 179: MIDI assignments: a CC on a control (`cc`), a CC, a note or a program change on an action (`ma`),
// for every preset or only the one in use (open-stomp-firmware: apps/v7-ui/midiassign.h, ccmap.h). The same file in
// app/src and web-app/src/fw.

import { FOOTSWITCH_ACTIONS, FS_PER_PRESET, INSTANCES, instBlock, SETTINGS_GROUPS, formatValue, type FwParam, type InstId } from "./fwParams";

export interface Msg {
  kind: "cc" | "note" | "pc";
  num: number;
  /** 1 to 16; 0 (a control's): the channel the pedal receives on. */
  ch: number;
}
/** What a message moves: a control by its key, or an action by its number. */
export type Target = { key: string } | { act: number };
export interface Assign {
  /** Only in the preset in use. */
  pre: boolean;
  to: Target;
  msg: Msg;
  /** A control: how far the message moves it, in percent of its range (from above to: the other way round). */
  from: number;
  till: number;
  /** A control: the effect it belongs to + 1 (0: whatever is in the block), and whether that one plays now. */
  pin: number;
  live: boolean;
  /** An action: only while the button is held (a block), or a button that latches (the others). */
  held: boolean;
}

export const sameTarget = (a: Target, b: Target) => ("key" in a ? "key" in b && a.key === b.key : "act" in b && a.act === b.act);
export const sameMsg = (a: Msg, b: Msg) => a.kind === b.kind && a.num === b.num && (!a.ch || !b.ch || a.ch === b.ch);
const same = (a: Assign, b: Assign) => JSON.stringify(a) === JSON.stringify(b);
/** The ones a message or a control may have more than once: the pedal tells them apart by all this. */
const slot = (a: Assign) => `${a.pre}|${JSON.stringify(a.to)}|${a.msg.kind},${a.msg.num},${"act" in a.to ? a.msg.ch : ""}|${a.pin}`;

/* ---- what the pedal says ---- */

const ints = (f: string[]) => f.map((x) => Number.parseInt(x, 10));

/** `cc n=1/0 g,20,delay_mix,0,100,0,0,1 ...` (`cc list ch pd pin`). The pedals' own entries (from 128) are left out. */
export function parseCc(line: string): Assign[] | null {
  if (!line.startsWith("cc n=")) return null;
  return line.split(/\s+/).slice(2).flatMap((w): Assign[] => {
    const f = w.split(",");
    const [num, from, till, ch, pin, live] = ints([f[1], f[3], f[4], f[5], f[6], f[7]]);
    if (f.length !== 8 || num > 127 || f[2] === "none") return [];
    return [{ pre: f[0] === "p", to: { key: f[2] }, msg: { kind: "cc", num, ch }, from, till, pin, live: live === 1, held: false }];
  });
}

const isKind = (k: string): k is Msg["kind"] => k === "cc" || k === "note" || k === "pc";

/** `ma n=1/0 g,13,note,40,2,0 ...` */
export function parseMa(line: string): Assign[] | null {
  if (!line.startsWith("ma n=")) return null;
  return line.split(/\s+/).slice(2).flatMap((w): Assign[] => {
    const f = w.split(",");
    const [act, num, ch, how] = ints([f[1], f[3], f[4], f[5]]);
    if (f.length !== 6 || !isKind(f[2])) return [];
    return [{ pre: f[0] === "p", to: { act }, msg: { kind: f[2], num, ch }, from: 0, till: 100, pin: 0, live: true, held: how === 1 }];
  });
}

const parseMsg = (s: string | undefined): Msg | null => {
  const [kind, num, ch] = (s ?? "").split(",");
  return isKind(kind) ? { kind, num: Number(num), ch: Number(ch) } : null;
};

/** `ma state on|off last=cc,45,3,5 got=cc,45,3`: listening or not, the last message, and the one it settled on. */
export function parseState(line: string): { on: boolean; last: Msg | null; value: number; got: Msg | null } | null {
  const m = /^ma state (on|off)/.exec(line);
  if (!m) return null;
  const field = (k: string) => line.split(/\s+/).find((w) => w.startsWith(`${k}=`))?.slice(k.length + 1);
  const last = field("last");
  return { on: m[1] === "on", last: parseMsg(last), value: Number(last?.split(",")[3] ?? 0), got: parseMsg(field("got")) };
}

/* ---- what to tell it ---- */

const scope = (a: Assign) => (a.pre ? "p" : "g");

function setLine(a: Assign): string {
  const { kind, num, ch } = a.msg;
  return "key" in a.to
    ? `cc set ${scope(a)} ${num} ${a.to.key} ${a.from} ${a.till} ${ch} ${a.pin < 0 ? "pin" : a.pin}`
    : `ma set ${scope(a)} ${a.to.act} ${kind} ${num} ${ch || 1} ${a.held ? 1 : 0}`;
}
const delLine = (a: Assign) =>
  "key" in a.to ? `cc del ${scope(a)} ${a.msg.num} ${a.to.key}${a.live ? " live" : ""}` : `ma del ${scope(a)} ${a.to.act} ${a.msg.kind} ${a.msg.num} ${a.msg.ch || 1}`;

/** The commands that take the pedal from one list to another. */
export function planOf(from: Assign[], to: Assign[]): string[] {
  const kept = new Set(to.map(slot));
  const was = new Map(from.map((a) => [slot(a), a]));
  return [
    ...from.filter((a) => !kept.has(slot(a))).map(delLine),
    ...to.filter((a) => !was.has(slot(a)) || !same(a, was.get(slot(a))!)).map(setLine),
  ];
}

/** A new one, tied to the effect its block plays now. rx: the channel the pedal receives on (0: all). */
export const newAssign = (to: Target, msg: Msg, rx: number): Assign => ({
  pre: false,
  to,
  msg: "key" in to ? { ...msg, ch: rx && rx !== msg.ch ? msg.ch : 0 } : msg,
  from: 0,
  till: 100,
  pin: "key" in to ? -1 : 0,
  live: true,
  held: false,
});

/** Room on the pedal (main.c CC_G, CC_P, MA_G, MA_P). */
const ROOM = { cc: [32, 16], ma: [32, 8] };
export const isFull = (list: Assign[], to: Target, pre: boolean) =>
  list.filter((a) => a.pre === pre && "key" in a.to === "key" in to).length >= ROOM["key" in to ? "cc" : "ma"][pre ? 1 : 0];

/* ---- names ---- */

const TOOLS = ["Tuner", "Footswitch mode", "Looper: undo / redo", "Looper: clear", "Home view"];
export const ACT = { prevPreset: 0, nextPreset: 1, tap: 10, prevScene: 11, nextScene: 12, scene: (n: number) => 12 + n, loopRec: 17, loopStop: 18, tuner: 100, fsMode: 101, loopUndo: 102, loopClear: 103, home: 104 };
export const actName = (a: number) => (a >= ACT.tuner ? TOOLS[a - ACT.tuner] : FOOTSWITCH_ACTIONS[a]) ?? `Action ${a}`;
/** Turned on and off by its button: it can also follow it (While held). */
export const isBlockAct = (a: number) => a < ACT.tuner && actName(a).endsWith("on/off");

/** The action that switches this block: by its name in the chain ("OD/FX 2"; the first of its kind has the plain one). */
export const blockTarget = (id: InstId, name: string): Target => {
  const act = FOOTSWITCH_ACTIONS.indexOf(`${name.replace(/ 1$/, "")} on/off`);
  return act >= 0 ? { act } : { key: instBlock(id).on };
};

/** The actions in groups, as the pedal lists them; the blocks: those in the chain, and those `used`. */
export function actGroups(order: InstId[], names: Record<InstId, string>, used: number[]): { title: string; acts: number[] }[] {
  const inChain = order.flatMap((id) => {
    const t = blockTarget(id, names[id]);
    return "act" in t ? [t.act] : [];
  });
  return [
    { title: "Scenes", acts: [13, 14, 15, 16, ACT.prevScene, ACT.nextScene] },
    { title: "Presets", acts: [ACT.prevPreset, ACT.nextPreset] },
    { title: "Tools", acts: [ACT.tuner, ACT.tap, ACT.fsMode, ACT.home] },
    { title: "Looper", acts: [ACT.loopRec, ACT.loopStop, ACT.loopUndo, ACT.loopClear] },
    { title: "Blocks", acts: [...new Set([...inChain, ...used.filter((a) => isBlockAct(a) && a !== FS_PER_PRESET)])] },
  ];
}

/** "CC 20", "Note 60", "PC 5", and its channel when that isn't the usual one. */
export function msgText(m: Msg, rx = 0): string {
  const usual = m.ch === 0 || m.ch === (rx || 1);
  return `${{ cc: "CC", note: "Note", pc: "PC" }[m.kind]} ${m.num}${usual ? "" : `, ch ${m.ch}`}`;
}

/** The preset a program change loads when nothing is assigned to it (`pc_off` says which one PC 0 is). A CC does only what it is assigned to. */
export const presetOf = (m: Msg, pcOff: number): string | null =>
  m.kind === "pc" && m.num >= pcOff && m.num - pcOff < 100 ? `Preset ${m.num - pcOff + 1}` : null;

export interface Conflict {
  /** What the message does already. */
  names: string[];
  /** The assignments that go if the new one replaces them (none: the preset a program change loads, which an assignment takes over). */
  others: Assign[];
}
/** What else a message moves: the assignments in use, or else the preset it loads. */
export function conflictOf(list: Assign[], to: Target, msg: Msg, pcOff: number, nameOf: (t: Target) => string): Conflict | null {
  const others = list.filter((a) => a.live && sameMsg(a.msg, msg) && !sameTarget(a.to, to));
  if (others.length > 0) return { names: [...new Set(others.map((a) => nameOf(a.to)))], others };
  if (list.some((a) => sameMsg(a.msg, msg))) return null;
  const preset = presetOf(msg, pcOff);
  return preset ? { names: [preset], others: [] } : null;
}

/** A control with its block's name. */
export interface Control {
  block: InstId | null;
  label: string;
  param: FwParam | null;
}
const EXTRA: Record<string, string> = { volume: "Volume", volume_pedal: "Volume pedal", drums: "Drums", looper: "Looper" };

/**
 * The control a key is. knobsOf: an installed effect's controls in that block, by its number (null: not on the pedal);
 * typeOf: the block's type now; pin: the effect the assignment belongs to + 1.
 */
export function controlOf(key: string, pin: number, typeOf: (id: InstId) => number, knobsOf: (id: InstId, type: number) => FwParam[] | null): Control {
  for (const id of INSTANCES) {
    const b = instBlock(id);
    if (key === b.on) return { block: id, label: "On / Off", param: null };
    if (key === b.type?.key) return { block: id, label: b.type.label, param: null };
    const now = pin > 0 ? pin - 1 : typeOf(id);
    const type = b.type;
    // (a main block's factory types have keys of their own: whichever has this one)
    const types = type ? [now, ...type.labels!.map((_, i) => i).filter((i) => i !== now)] : [0];
    for (const t of types) {
      const params = type && t > type.hi ? knobsOf(id, t) : b.params(t);
      const param = params?.find((x) => x.key === key);
      if (param) return { block: id, label: param.label, param };
    }
    if (new RegExp(`^(${id}_k|${{ drive: "od", mod: "mod", delay: "dly", rev: "rev", eq: "eq", gate: "gate" }[id as string] ?? id}_m)\\d+$`).test(key))
      return { block: id, label: `Knob ${Number(/\d+$/.exec(key)![0]) + 1}`, param: null };
  }
  const setting = SETTINGS_GROUPS.flatMap((g) => g.settings).find((s) => s.key === key);
  return { block: null, label: setting?.label ?? EXTRA[key] ?? key.replace(/_/g, " "), param: setting ?? null };
}

/** The value a control takes at `percent` of its range, as the pedal works it out (ccmap.h cc_valuef). */
export function atPercent(x: FwParam, percent: number): number {
  const f = percent / 100;
  if (x.log ?? (x.unit == null && x.lo > 0 && x.hi >= 10 * x.lo)) return x.lo * (x.hi / x.lo) ** f;
  const v = x.lo + f * (x.hi - x.lo);
  return x.fmt === "list" ? Math.round(v) : v;
}
export const percentText = (x: FwParam | null, percent: number) => (x ? formatValue(x, atPercent(x, percent)) : `${percent}%`);

