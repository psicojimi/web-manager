// From one sound to another, as the commands the pedal takes one by one (undo, comparing, putting a preset back).
import { allKeys, INSTANCES, rowKey, SCENES, sceneNameKey, type InstId } from "./fwParams";
import { chainOrder, chainRows } from "./fwChain";

export type Values = Map<string, number>;
/** A value to set, or the chain: `free` / `fixed`, or its blocks in order. */
export type Step = { key: string; value: number } | { chain: string };

const KEYS = new Set([...allKeys(), ...Array.from({ length: SCENES }, (_, i) => sceneNameKey(i + 1))]);
const MODULE_KNOB = /^(od|mod|dly|rev|eq|gate|wah|ampsim|comp|(drive|eq|mod|delay|rev|ampsim|comp)\d+)_[mk]\d+$/;
const CHAIN_KEY = /^(pos_|row_|chain_free$)/;

/** Whether a field of the status line is part of the preset. */
export const isPresetKey = (key: string) => KEYS.has(key) || MODULE_KNOB.test(key);

/** The preset's values in the status line (not the Wah's position: that is where the pedal is). */
export function presetValues(fields: Record<string, string>): Values {
  const out: Values = new Map();
  for (const key in fields) {
    const v = Number.parseFloat(fields[key]);
    if (isPresetKey(key) && key !== "wah_pos" && Number.isFinite(v)) out.set(key, v);
  }
  return out;
}

/** The type of the block whose knobs start over when it changes (main.c x_poll, tv_knobs_poll). */
export function typeKeyOf(key: string): string | null {
  const copy = /^((?:drive|eq|mod|delay|rev)\d+|ampsim2?|comp2?|wah)_/.exec(key);
  if (copy) return `${copy[1]}_type`;
  const main = /^(od|mod|dly|rev|eq|gate)_m\d+$/.exec(key);
  return main ? `${main[1] === "dly" ? "delay" : main[1]}_type` : null;
}

const asFields = (v: Values): Record<string, string> => Object.fromEntries([...v].map(([k, x]) => [k, String(x)]));

/** The chain's blocks in order, and the Split's row each one is in. */
export function chainOf(v: Values): { free: boolean; order: InstId[]; rows: Partial<Record<InstId, 0 | 1 | 2>> } {
  const f = asFields(v);
  const order = chainOrder(f);
  return { free: (v.get("chain_free") ?? 0) > 0.5, order, rows: chainRows(f, order) };
}

/**
 * What takes the pedal from `now` to `want` (which may name only some values). The rows of the blocks that stay come
 * before the chain and those of the ones that join after it, as the pedal works out both together (main.c
 * chain_normalize); then the types, and a block whose type changes gets all its knobs again.
 */
export function soundPlan(now: Values, want: Values): Step[] {
  const steps: Step[] = [];
  if ([...want.keys()].some((k) => CHAIN_KEY.test(k))) {
    const from = chainOf(now);
    const to = chainOf(new Map([...now, ...want]));
    if (from.free !== to.free) steps.push({ chain: to.free ? "free" : "fixed" });
    const split = from.order.includes("split") && to.order.includes("split");
    const late: Step[] = [];
    for (const id of to.order) {
      const row = to.rows[id] ?? 0;
      const stays = split && from.free && from.order.includes(id);
      if (stays ? row !== (from.rows[id] ?? 0) : row !== 0) (stays ? steps : late).push({ key: rowKey(id), value: row });
    }
    if (from.order.join() !== to.order.join() || from.free !== to.free) steps.push({ chain: to.order.join(",") || "empty" });
    steps.push(...late);
  }
  const rest = [...want].filter(([k]) => !CHAIN_KEY.test(k));
  const differs = (k: string, v: number) => Math.fround(v) !== Math.fround(now.get(k) ?? Number.NaN);
  const isType = (k: string) => /_type$/.test(k);
  const types = rest.filter(([k, v]) => isType(k) && differs(k, v));
  const retyped = new Set(types.map(([k]) => k));
  for (const [key, value] of types) steps.push({ key, value });
  for (const [key, value] of rest) {
    if (!isType(key) && (differs(key, value) || retyped.has(typeKeyOf(key) ?? ""))) steps.push({ key, value });
  }
  return steps;
}

/** The values that come back with an undone change of `key`: its block's knobs too, when that is its type. */
export function valuesWith(key: string, now: Values): Values {
  const out: Values = new Map();
  for (const [k, v] of now) if (k === key || (/_type$/.test(key) && typeKeyOf(k) === key)) out.set(k, v);
  return out;
}

const ON_KEYS = allKeys().filter((k) => INSTANCES.includes(k as InstId) || ["od", "reverb"].includes(k));

/** All that an edit of the chain may change. */
export const chainValues = (now: Values): Values => new Map([...now].filter(([k]) => CHAIN_KEY.test(k) || ON_KEYS.includes(k)));
