// A stored preset, taken apart into the commands that make it again on the pedal: a preset can only be written whole over
// USB, so over Bluetooth it is made in an empty place, value by value, and saved there.
import { encode, rowKey, SCENES } from "./fwParams";
import type { StoredPreset } from "./presetImage";
import { chainOf, soundPlan, typeKeyOf, type Step, type Values } from "./soundPlan";

export interface PresetParts {
  free: boolean;
  /** Scene 1's values, then what each of the others changes. */
  scenes: Values[];
  /** `cc set p …` and `fsmap set …`: its MIDI map and its Per Preset footswitches. */
  maps: string[];
}

/** An entry of the MIDI map (ccmap.h cc_load_entry), as `cc set` takes it. */
function ccCommand(key: string, value: number): string | null {
  const channel = /^@[A-P]/.test(key) ? key.charCodeAt(1) - 64 : 0;
  const target = key.slice(channel ? 2 : 1);
  if (value < 0 || value >= 1 << 22) return null;
  const cc = (value & 127) + (value >> 21 ? 128 : 0);
  return `cc set p ${cc} ${target === "-" ? "none" : target} ${(value >> 7) & 127} ${(value >> 14) & 127} ${channel}`;
}

export function takeApart(p: StoredPreset): PresetParts {
  const scenes: Values[] = Array.from({ length: SCENES }, () => new Map());
  const maps: string[] = [];
  const flips = new Map<string, { key: string; a: number; b: number }>();
  for (const [key, value] of p.values) {
    const scene = /^[2-4]/.test(key) ? Number(key[0]) : 0;
    const side = { "[": "l", "]": "l", "{": "r", "}": "r" }[key[0]];
    if (scene) scenes[scene - 1].set(key.slice(1), value);
    else if (key[0] === "@") maps.push(ccCommand(key, value) ?? "");
    else if (side) {
      const f = flips.get(side) ?? { key: key.slice(1), a: value, b: value };
      f[key[0] === "[" || key[0] === "{" ? "a" : "b"] = value;
      flips.set(side, f);
    } else scenes[0].set(key, value);
  }
  flips.forEach((f, side) => maps.push(`fsmap set ${side} ${f.key} ${encode(f.a)} ${encode(f.b)}`));
  // (older presets don't say: the pedal follows the global mappings unless the preset has some)
  if (!scenes[0].has("map_own")) scenes[0].set("map_own", maps.some((m) => m.startsWith("cc")) ? 1 : 0);
  return { free: (scenes[0].get("chain_free") ?? 0) > 0.5, scenes, maps: maps.filter(Boolean) };
}

const EMPTY: Values = new Map([["chain_free", 1]]);

/** The chain first: the pedal then reports the blocks in it, each value at its default. */
export function chainSteps({ free, scenes: [first] }: PresetParts): Step[] {
  const { order, rows } = chainOf(first);
  if (free && !order.length) return [];
  return [{ chain: order.join(",") }, ...order.flatMap((id) => (free && rows[id] ? [{ key: rowKey(id), value: rows[id] }] : []))];
}

/** What a stored preset leaves out is at its default; the values of a block that gets another type have to be said. */
const complete = (stored: Values, defaults: Values): Values => {
  const out: Values = new Map(stored);
  for (const [k, v] of defaults) if (!out.has(k) && typeKeyOf(k)) out.set(k, v);
  for (const k of ["amp_mode", "cab_len"]) if (!out.has(k)) out.set(k, 0);
  for (const key of stored.keys()) {
    const m = /^(od|mod|delay|rev)_type$/.exec(key);
    if (!m || (stored.get(key) ?? 0) < 1000) continue; // (an installed effect's knobs)
    for (let j = 0; j < 8; j++) {
      const knob = `${m[1] === "delay" ? "dly" : m[1]}_m${j}`;
      if (!out.has(knob)) out.set(knob, 0);
    }
  }
  return out;
};

/** Every scene's values, the chain made and `defaults` reported: scene 1's, then the others' that differ. */
export function sceneSteps(parts: PresetParts, defaults: Values): { scene: number; steps: Step[] }[] {
  const noChain = (v: Values): Values => new Map([...v].filter(([k]) => !/^(pos_|row_|chain_free$)/.test(k)));
  const first = noChain(complete(parts.scenes[0], defaults));
  // (values at their default needn't be sent, except to a block with another type)
  const out = [{ scene: 1, steps: soundPlan(noChain(new Map([...defaults, ...EMPTY])), first) }];
  parts.scenes.slice(1).forEach((own, i) => {
    if (own.size) out.push({ scene: i + 2, steps: soundPlan(new Map([...defaults, ...first]), new Map([...first, ...noChain(own)])) });
  });
  return out;
}

/** The keys that came out different, reading the preset back. */
export function differences(want: StoredPreset, got: StoredPreset): string[] {
  const flat = (p: StoredPreset) => new Map(p.values.map(([k, v]) => [k[0] === "@" ? `${k}=${v}` : k, Math.fround(v)]));
  const [a, b] = [flat(want), flat(got)];
  const ignored = (k: string) => k === "map_own" || k === "wah_pos";
  return [...new Set([...a.keys(), ...b.keys()])].filter((k) => !ignored(k) && a.get(k) !== b.get(k));
}
