// What the pedal says about itself (`desc`, firmware apps/v7-ui/desc.h): its settings with their names, lists and
// ranges, the factory types' controls, EQ presets and scene names. The Manager keeps a baseline (the firmware it was
// written for) and only what a pedal's description differs from it changes the tables in fwParams.ts, so today's
// screens look as they did and a newer firmware's news shows without rebuilding the Manager.

import BASELINE from "./desc-baseline.txt?raw";
import {
  DELAY_TYPES, DELAY_PARAMS, EQ_PARAMS, EQ_PRESETS, EQ_TYPES, GEQ_PRESETS, MOD_PARAMS, MOD_TYPES, OD_PARAMS, OD_TYPES,
  REV_PARAMS, REV_TYPES, SCENE_NAMES, SETTING_HINTS, SETTINGS_GROUPS, MIXER_SETTINGS, BLOCKS,
  type Fmt, type FwParam, type FwSetting,
} from "./fwParams";

/** ui.h enum ui_fmt. */
const FMTS: (Fmt | null)[] = ["tenth", "pct", "db", "ms", "list", "hz", "onoff", null, "q", "lcut", "hcut", "cent", "int", "int", "pan", "db", "db"];
const LOG: Fmt[] = ["hz", "q", "lcut", "hcut"];

export const BASELINE_ITEMS: string[] = BASELINE.split("\n").filter(Boolean);

export function fnv(text: string, h = 2166136261): number {
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return h;
}
/** The pedal's checksum of a whole description (`desc sum=`). */
export const descSum = (items: string[]) => items.reduce((h, it) => fnv(`${it} `, h), 2166136261);

const text = (s = "") => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
const labelsOf = (s = "") => (s ? s.split(";").map(text) : []);
/** "Charge from Computer" -> "Charge from computer": the app's sentence case (capitals kept in short words like IR). */
const sentence = (s: string) => s.replace(/(?<=\s)[A-Z](?=[a-z])/g, (c) => c.toLowerCase());

const itemId = (item: string) => {
  const f = item.split(",", 3);
  return f[0] === "t" ? `t,${f[1]},${f[2]}` : `${f[0]},${f[1]}`;
};

const undo: (() => void)[] = [];
function setProp<T extends object, K extends keyof T>(o: T, k: K, v: T[K]) {
  const had = k in o;
  const old = o[k];
  o[k] = v;
  undo.push(() => {
    if (had) o[k] = old;
    else delete o[k];
  });
}
function setList<T>(list: T[], next: T[]) {
  const old = [...list];
  list.splice(0, list.length, ...next);
  undo.push(() => list.splice(0, list.length, ...old));
}

function param(key: string, label: string, lo: number, hi: number, step: number, code: number, labels: string[]): FwParam | null {
  const fmt = FMTS[code];
  if (!fmt) return null;
  const list = fmt === "list";
  return {
    key,
    label: sentence(label),
    lo,
    hi: list && labels.length ? lo + labels.length - 1 : hi,
    fmt,
    step: LOG.includes(fmt) ? 200 : step || 1,
    ...(list ? { labels } : {}),
    ...(code === 16 ? { offAtLo: true } : {}),
  };
}

const allSettings = (): FwSetting[] => [...SETTINGS_GROUPS.flatMap((g) => g.settings), ...MIXER_SETTINGS];

/** A setting's item: [s, key, lo, hi, step, fmt, group, name, help, labels]; `was`: the baseline's ([] new). */
function applySetting(f: string[], was: string[]) {
  const [, key, lo, hi, step, fmt, group, name, help, labels] = f;
  if (name === undefined) return; // (no menu shows it: nothing to draw)
  const changed = (i: number) => f[i] !== was[i];
  const known = allSettings().filter((s) => s.key === key && s.bit === undefined);
  if (!known.length) {
    const p = param(key, text(name), Number(lo), Number(hi), Number(step), Number(fmt), labelsOf(labels));
    if (!p) return;
    const title = text(group);
    let to = SETTINGS_GROUPS.find((g) => g.title === title);
    if (!to) {
      setList(SETTINGS_GROUPS, [...SETTINGS_GROUPS, (to = { title, settings: [] })]);
    }
    setList(to.settings, [...to.settings, { ...p, newer: true }]);
    if (help) setProp(SETTING_HINTS, key, text(help));
    return;
  }
  for (const s of known) {
    if (changed(7)) setProp(s, "label", sentence(text(name)));
    if (changed(2)) setProp(s, "lo", Number(lo));
    if (changed(9) && s.fmt === "list" && !s.themes) {
      const next = labelsOf(labels);
      // shared lists (the footswitches' jobs) change in place
      if (s.labels) setList(s.labels as string[], next);
      else setProp(s, "labels", next);
      setProp(s, "hi", s.lo + next.length - 1);
    } else if (changed(3)) setProp(s, "hi", Number(hi));
  }
  if (changed(8) && help) setProp(SETTING_HINTS, key, text(help));
}

/** Firmware block kinds (main.c kind numbers) with types: their names and each type's controls. */
const TYPED: Record<string, { names: string[]; params: FwParam[][]; block: string }> = {
  "1": { names: OD_TYPES as unknown as string[], params: OD_PARAMS, block: "drive" },
  "4": { names: EQ_TYPES as unknown as string[], params: EQ_PARAMS, block: "eq" },
  "5": { names: MOD_TYPES as unknown as string[], params: MOD_PARAMS, block: "mod" },
  "6": { names: DELAY_TYPES as unknown as string[], params: DELAY_PARAMS, block: "delay" },
  "7": { names: REV_TYPES as unknown as string[], params: REV_PARAMS, block: "rev" },
};

/** A type's item: [t, kind, type, name, row..] with row key:name:lo:hi:step:fmt:labels. */
function applyType(f: string[], was: string[]) {
  const to = TYPED[f[1]];
  if (!to) return;
  const t = Number(f[2]);
  if (f[3] !== was[3]) {
    const names = [...to.names];
    names[t] = text(f[3]);
    setList(to.names, names);
    const type = BLOCKS.find((b) => b.id === to.block)?.type;
    if (type) {
      if (type.labels && type.labels !== to.names) setList(type.labels as string[], names);
      setProp(type, "hi", names.length - 1);
    }
  }
  if (f.slice(4).join(",") === was.slice(4).join(",")) return;
  const old = to.params[t] ?? [];
  const next = f.slice(4).flatMap((row) => {
    const [key, name, lo, hi, step, fmt, labels] = row.split(":");
    const before = was.slice(4).find((r) => r === row);
    const mine = old.find((x) => x.key === key);
    if (before && mine) return [mine]; // unchanged: the app's own wording
    const p = param(key, text(name), Number(lo), Number(hi), Number(step), Number(fmt), labelsOf(labels));
    return p ? [p] : [];
  });
  const all = [...to.params];
  all[t] = next;
  setList(to.params, all);
}

/** EQ presets' item: [e, set, name:v;v.., ..]; sets 0..2 the EQ's types, 3 the Global EQ. */
function applyPresets(f: string[]) {
  const to = f[1] === "3" ? GEQ_PRESETS : EQ_PRESETS[Number(f[1])];
  if (!to) return;
  setList(
    to,
    f.slice(2).map((e) => {
      const [name, values] = e.split(":");
      return { name: text(name), values: values.split(";").map(Number) };
    })
  );
}

/** Back to the app's own tables, then what `items` differ from the baseline in (null: just the app's own). */
export function applyDesc(items: string[] | null, baseline = BASELINE_ITEMS) {
  while (undo.length) undo.pop()!();
  if (!items) return;
  const base = new Map(baseline.map((i) => [itemId(i), i]));
  const seen = new Set<string>();
  for (const item of items) {
    const id = itemId(item);
    seen.add(id);
    const was = base.get(id);
    if (was === item) continue;
    const f = item.split(",");
    const w = was?.split(",") ?? [];
    if (f[0] === "s") applySetting(f, w);
    else if (f[0] === "t") applyType(f, w);
    else if (f[0] === "e") applyPresets(f);
    else if (f[0] === "l" && f[1] === "scenes") setList(SCENE_NAMES as unknown as string[], labelsOf(f[2]));
  }
  // settings the pedal no longer has
  for (const id of base.keys()) {
    if (seen.has(id) || !id.startsWith("s,")) continue;
    const key = id.slice(2);
    for (const g of SETTINGS_GROUPS)
      if (g.settings.some((s) => s.key === key)) setList(g.settings, g.settings.filter((s) => s.key !== key));
  }
}

/* ---- reading it from the pedal ---- */

type Ask = (line: string, matchEnd: (line: string) => boolean) => Promise<string[]>;
const done = (start: string) => (l: string) => l.startsWith(start) || l.startsWith("err") || l.startsWith("?") || l.startsWith("ok");

/**
 * The pedal's description: null when its firmware has none. Only the items not in `known` are read (by their
 * checksums), so a new firmware costs what changed in it.
 */
export async function readDesc(ask: Ask, known: string[][], live: () => boolean): Promise<string[] | null> {
  const find = async (line: string, re: RegExp) => (await ask(line, done("desc "))).map((l) => re.exec(l)).find(Boolean);
  const head = await find("desc", /^desc n=(\d+) sum=(\d+)/);
  if (!head || !live()) return null;
  const n = Number(head[1]);
  const sum = Number(head[2]);
  const whole = known.find((k) => k.length === n && descSum(k) === sum);
  if (whole) return whole;

  const sums = await find("desc sums", /^desc sums=([0-9a-f]+)/);
  if (!sums || sums[1].length !== 8 * n) throw new Error("desc: bad sums");
  const have = new Map(known.flat().map((i) => [fnv(i), i]));
  const items: (string | undefined)[] = Array.from({ length: n }, (_, i) => have.get(Number.parseInt(sums[1].slice(8 * i, 8 * i + 8), 16)));
  for (let from = items.indexOf(undefined); from >= 0; from = items.indexOf(undefined)) {
    if (!live()) return null;
    let to = from + 1;
    while (to < n && items[to] === undefined) to++;
    const line = (await ask(`desc ${from} ${to}`, done("desc "))).find((l) => l.startsWith(`desc i=${from} `));
    const words = line?.trim().split(" ") ?? [];
    const got = words.slice(3);
    if (!got.length) throw new Error("desc: no items");
    got.forEach((item, k) => (items[from + k] = item));
  }
  const all = items as string[];
  if (descSum(all) !== sum) throw new Error("desc: checksum");
  return all;
}
