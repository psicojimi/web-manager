import type { FwParam, InstId, KindId } from "./fwParams";

/** An installed module's number starts here (osfx_abi.h OSFX_NUM_BASE); below it, the factory types. */
export const NUM_BASE = 0x800000;

/** The block kinds as the pedal numbers them (dsp/fx_engine.h K_*). */
const KIND_TO_NUM: Partial<Record<KindId, number>> = {
  drive: 1,
  mod: 5,
  delay: 6,
  rev: 7,
  // firmware build 178: these take modules too
  gate: 0,
  eq: 4,
  wah: 8,
  // 177
  ampsim: 10,
  comp: 11,
};
/** A module's knobs at most (osfx_abi.h OSFX_MAX_KNOBS; 8 before firmware build 176). */
export const MAX_KNOBS = 16;

const UNITS = ["", "%", "dB", "Hz", "ms", "cents", "semitones", "ratio", "list"];

/** The main blocks' keys for a module's knobs (from app/src/fwModules.ts). */
const KNOB_PREFIX: Partial<Record<InstId, string>> = {
  drive: "od_m",
  mod: "mod_m",
  delay: "dly_m",
  rev: "rev_m",
  eq: "eq_m",
  gate: "gate_m",
};
/** The Wah's own controls are a module's first three knobs. */
const WAH_KNOBS = ["wah_pos", "wah_mix", "wah_level"];

export interface FxKnobInfo {
  name: string;
  lo: number;
  hi: number;
  def: number;
  unit: number;
  taper: number;
  labels: string[];
}

export interface FxModuleInfo {
  index: number;
  num: number;
  val: number;
  kind?: string;
  kindNum?: number;
  place?: string;
  id?: string;
  name: string;
  author?: string;
  about?: string;
  /** Search words: cloned pedal and style (`tags=`). */
  tags?: string;
  /** Build 202: `view=`, "" or absent: none (fwView.ts). */
  view?: string;
  origin?: string;
  knobs: FxKnobInfo[];
  raw: string;
}

export interface FxListHeader {
  count: number;
  storeUsed?: number;
  storeCap?: number;
  maxBytes?: number;
  sum?: string;
}

export interface TypeChoice {
  value: number;
  label: string;
  module: FxModuleInfo | null;
  missing?: boolean;
}

export const kindNumber = (kind: KindId): number | null => KIND_TO_NUM[kind] ?? null;
export const isInstalledNum = (n: number): boolean => n >= NUM_BASE;
/** The block kind a module's `kind=` number goes in; null: none this app knows. */
export const kindOfNumber = (n: number | undefined): KindId | null => (Object.keys(KIND_TO_NUM) as KindId[]).find((k) => KIND_TO_NUM[k] === n) ?? null;

/** The exact firmware key for knob `j` of an installed module in this block or copy. */
export const knobKey = (id: InstId, j: number): string =>
  id === "wah" && WAH_KNOBS[j] ? WAH_KNOBS[j] : KNOB_PREFIX[id] ? `${KNOB_PREFIX[id]}${j}` : `${id}_k${j}`;

/** Convert a module's knob definition from `fxinfo` into an editable `FwParam`. */
export function knobParam(k: FxKnobInfo, key: string): FwParam {
  const unit = UNITS[k.unit] ?? "";
  if (unit === "list" || k.labels.length > 0) {
    const labels =
      k.labels.length > 0
        ? k.labels
        : Array.from(
            { length: Math.max(1, Math.round(k.hi - k.lo) + 1) },
            (_, i) => String(Math.round(k.lo) + i)
          );
    return {
      key,
      label: k.name,
      lo: Math.round(k.lo),
      hi: Math.round(k.lo) + labels.length - 1,
      fmt: "list",
      step: 1,
      labels,
      def: Math.round(k.def),
    };
  }
  const log = k.taper === 1 && k.lo > 0;
  const span = k.hi - k.lo;
  const step = log ? 200 : unit === "%" && span <= 2 ? 0.01 : span >= 50 ? 1 : span / 100 || 0.01;
  return { key, label: k.name, lo: k.lo, hi: k.hi, fmt: "fx", step, unit, log, def: k.def };
}

const isShown = (m: FxModuleInfo) => m.place === "factory" || m.place === "installed";

const moduleLabel = (fixed: readonly string[], m: FxModuleInfo) =>
  (!isInstalledNum(m.val) && m.place !== "installed" ? fixed[m.val] : null) ?? m.name;

function ofKind(blockKind: KindId, modules: FxModuleInfo[]): FxModuleInfo[] | null {
  const k = kindNumber(blockKind);
  if (k == null) return null;
  const mine = modules.filter((m) => m.kindNum === k);
  return mine.length > 0 ? mine : null;
}

/** Find the installed module for a block's current type value (`>= 0x800000`). */
export function findInstalledModule(
  blockKind: KindId,
  modules: FxModuleInfo[],
  t: number
): FxModuleInfo | null {
  const k = kindNumber(blockKind);
  if (k == null || !isInstalledNum(t)) return null;
  return (
    modules.find((m) => m.kindNum === k && (m.val === t || m.num === t) && m.place === "installed") ??
    modules.find((m) => m.kindNum === k && (m.val === t || m.num === t)) ??
    modules.find((m) => m.val === t || m.num === t) ??
    null
  );
}

/** Resolve the display name for a block's current type value (factory or installed custom module). */
export function resolveTypeLabel(
  blockKind: KindId,
  fixedLabels: readonly string[] | undefined,
  modules: FxModuleInfo[],
  t: number,
  fxLoaded = true
): string {
  const fixed = fixedLabels ?? [];
  const list = ofKind(blockKind, modules);
  if (!list) {
    if (fixed[t]) return fixed[t];
    if (isInstalledNum(t)) {
      const any = modules.find((m) => m.val === t || m.num === t);
      if (any) return any.name;
      return fxLoaded ? `Missing: ${t}` : "Loading…";
    }
    return "—";
  }
  const mine = list.filter((x) => x.val === t || x.num === t);
  const shown = mine.find(isShown);
  if (shown) return moduleLabel(fixed, shown);
  const hidden = mine.find((x) => x.place === "hidden");
  if (hidden) return `${moduleLabel(fixed, hidden)} (deleted)`;
  const any = modules.find((m) => m.val === t || m.num === t);
  if (any) return any.name;
  if (fixed[t]) return fixed[t];
  return fxLoaded ? `Missing: ${t}` : "Loading…";
}

/** Build the Type selector list: non-hidden factory types, then installed custom modules sorted by name. */
export function typeChoicesForBlock(
  blockKind: KindId,
  fixedLabels: readonly string[] | undefined,
  modules: FxModuleInfo[],
  current: number | null,
  fxLoaded = true
): TypeChoice[] {
  const fixed = fixedLabels ?? [];
  const list = ofKind(blockKind, modules);
  let out: TypeChoice[];
  if (!list) {
    out = fixed.map((label, i) => ({ value: i, label, module: null }));
  } else {
    const mine = list.filter(isShown);
    const factory = mine.filter((m) => !isInstalledNum(m.val)).sort((a, b) => a.val - b.val);
    const installed = mine
      .filter((m) => isInstalledNum(m.val))
      .sort((a, b) => a.name.localeCompare(b.name));
    out = [];
    for (const m of [...factory, ...installed]) {
      if (!out.some((c) => c.value === m.val)) {
        out.push({ value: m.val, label: moduleLabel(fixed, m), module: m });
      }
    }
    // the factory types not read yet (every one is in a complete list, the hidden ones too)
    if (!fxLoaded)
      fixed.forEach((label, value) => {
        if (!list.some((m) => m.val === value)) out.push({ value, label, module: null });
      });
    // the Gate's own Noise Gate is part of the firmware, not a module: the pedal doesn't list it
    if (blockKind === "gate" && fixed[0] && !out.some((c) => c.value === 0)) out.unshift({ value: 0, label: fixed[0], module: null });
    const rank = (c: TypeChoice) => (isInstalledNum(c.value) ? fixed.length : c.value);
    out.sort((a, b) => rank(a) - rank(b));
  }
  if (current != null && !out.some((c) => c.value === current) && (fxLoaded || !isInstalledNum(current))) {
    out.push({
      value: current,
      label: resolveTypeLabel(blockKind, fixed, modules, current, fxLoaded),
      module: null,
      missing: true,
    });
  }
  return out;
}

function percentDecode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

function parseKnob(v: string): FxKnobInfo | null {
  const p = v.split(",");
  if (p.length < 6) return null;
  const lo = Number.parseFloat(p[1]);
  const hi = Number.parseFloat(p[2]);
  const def = Number.parseFloat(p[3]);
  const unit = Number.parseInt(p[4], 10);
  const taper = Number.parseInt(p[5], 10);
  if (![lo, hi, def].every(Number.isFinite)) return null;
  const labels = p[6] ? p[6].split(";").map(percentDecode) : [];
  return {
    name: percentDecode(p[0]),
    lo,
    hi,
    def,
    unit: Number.isFinite(unit) ? unit : 0,
    taper: Number.isFinite(taper) ? taper : 0,
    labels,
  };
}

export function parseFxList(line: string): FxListHeader | null {
  const t = line.trim();
  if (!t.startsWith("fxlist ")) return null;
  let count: number | null = null;
  let storeUsed: number | undefined;
  let storeCap: number | undefined;
  let maxBytes: number | undefined;
  let sum: string | undefined;

  for (const part of t.split(/\s+/).slice(1)) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const k = part.slice(0, eq);
    const v = part.slice(eq + 1);
    if (k === "n") {
      const n = Number.parseInt(v, 10);
      if (Number.isFinite(n) && n >= 0) count = n;
    } else if (k === "store") {
      const [u, c] = v.split("/");
      const un = Number.parseInt(u, 10);
      const cn = Number.parseInt(c, 10);
      if (Number.isFinite(un)) storeUsed = un;
      if (Number.isFinite(cn)) storeCap = cn;
    } else if (k === "max") {
      const m = Number.parseInt(v, 10);
      if (Number.isFinite(m)) maxBytes = m;
    } else if (k === "sum") {
      sum = v;
    }
  }
  if (count == null) return null;
  return { count, storeUsed, storeCap, maxBytes, sum };
}

export function parseFxInfo(line: string, fallbackIndex: number): FxModuleInfo | null {
  const t = line.trim();
  if (!t.startsWith("fxinfo ")) return null;
  const kv: Record<string, string> = {};
  for (const tok of t.split(/\s+/).slice(1)) {
    const eq = tok.indexOf("=");
    if (eq > 0) {
      kv[tok.slice(0, eq)] = tok.slice(eq + 1);
    }
  }
  const index = kv.i != null ? Number.parseInt(kv.i, 10) : fallbackIndex;
  const num = kv.num != null ? Number.parseInt(kv.num, 10) : index;
  const val = kv.val != null ? Number.parseInt(kv.val, 10) : num;
  const kindNum = kv.kind != null ? Number.parseInt(kv.kind, 10) : undefined;
  const place = kv.where;
  const nknobs = kv.knobs != null ? Number.parseInt(kv.knobs, 10) : 0;
  const knobs: FxKnobInfo[] = [];
  for (let j = 0; j < Math.min(nknobs, MAX_KNOBS); j++) {
    const kRaw = kv[`k${j}`];
    if (!kRaw) continue;
    const parsed = parseKnob(kRaw);
    if (parsed) knobs.push(parsed);
  }
  const name = kv.name
    ? percentDecode(kv.name)
    : kv.id
      ? percentDecode(kv.id)
      : `FX ${index}`;
  return {
    index: Number.isFinite(index) ? index : fallbackIndex,
    num: Number.isFinite(num) ? num : fallbackIndex,
    val: Number.isFinite(val) ? val : Number.isFinite(num) ? num : fallbackIndex,
    kind: kv.kind,
    kindNum: Number.isFinite(kindNum) ? kindNum : undefined,
    place,
    id: kv.id ? percentDecode(kv.id) : undefined,
    name,
    author: kv.author ? percentDecode(kv.author) : undefined,
    about: kv.about ? percentDecode(kv.about) : undefined,
    tags: kv.tags ? percentDecode(kv.tags) : undefined,
    view: kv.view,
    origin: place ?? kv.origin ?? kv.src,
    knobs,
    raw: t,
  };
}
