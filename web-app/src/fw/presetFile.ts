// Preset files, the same as the desktop Manager's (app/src-tauri/src/fw_presets.rs): a zip with preset.json (.ospreset) or
// presets.json (.ospresets). This app can't read the NAM models and IRs out of the pedal, so its files name them only.
import { crc32, type StoredPreset } from "./presetImage";

/** A model or IR that a preset uses: its slot (1…100) on the pedal it came from, and its name there. */
export interface SlotName {
  slot: number;
  name: string;
}
export const SLOT_KEYS = { nam: "amp_model", ir: "cab_ir", nam2: "amp2_model", ir2: "cab2_ir" } as const;
export type SlotRole = keyof typeof SLOT_KEYS;

export interface FilePreset extends StoredPreset {
  /** Its number on the pedal it came from. */
  number: number | null;
  slots: Partial<Record<SlotRole, SlotName>>;
}

export interface PresetPack {
  exported: string;
  firmware: string | null;
  presets: FilePreset[];
}

export function packJson(pack: PresetPack): string {
  const one = ({ number, name, values, slots }: FilePreset) => ({
    number,
    name,
    values,
    nam: null,
    ir: null,
    names: slots,
    notes: Object.keys(slots).length ? ["Its NAM models and IRs aren't in this file, only their names."] : [],
  });
  const { exported, firmware, presets } = pack;
  const head = { format: 1, exported, firmware };
  return JSON.stringify(presets.length === 1 ? { ...head, ...one(presets[0]) } : { ...head, presets: presets.map(one) });
}

const NAME = /^[\x20-\x7e]{0,23}$/;
const KEY = /^[\x21-\x7e]{1,15}$/;

/** Reads and checks a file's JSON; throws what is wrong with it. */
export function parsePack(json: string): PresetPack {
  const d = JSON.parse(json);
  if (d?.format !== 1) throw new Error("It comes from a newer version.");
  const list: unknown = Array.isArray(d.presets) ? d.presets : [d];
  if (!Array.isArray(list) || !list.length || list.length > 100) throw new Error("It holds no presets.");
  const presets = list.map((p): FilePreset => {
    const ok =
      typeof p?.name === "string" &&
      NAME.test(p.name) &&
      Array.isArray(p.values) &&
      p.values.length <= 200 &&
      p.values.every((v: unknown) => Array.isArray(v) && typeof v[0] === "string" && KEY.test(v[0]) && Number.isFinite(v[1]));
    if (!ok) throw new Error(`A preset in it is damaged${typeof p?.name === "string" ? ` (${p.name})` : ""}.`);
    const slots: FilePreset["slots"] = {};
    for (const role of Object.keys(SLOT_KEYS) as SlotRole[]) {
      const from = p[role] ?? p.names?.[role]; // (the desktop Manager's, or this app's)
      if (from && typeof from.name === "string" && Number.isInteger(from.slot)) slots[role] = { slot: from.slot, name: from.name };
    }
    const number = Number.isInteger(p.number) && p.number >= 1 && p.number <= 100 ? p.number : null;
    return { number, name: p.name, values: p.values, slots };
  });
  return { exported: String(d.exported ?? ""), firmware: typeof d.firmware === "string" ? d.firmware : null, presets };
}

/** A zip with one file in it, not compressed. */
export function zipOne(name: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const n = new TextEncoder().encode(name);
  const local = 30 + n.length;
  const central = 46 + n.length;
  const b = new Uint8Array(local + data.length + central + 22);
  const v = new DataView(b.buffer);
  // version, flags, method, time, date (1 Jan 1980), checksum, sizes, the name's length
  const common = (at: number) => {
    v.setUint16(at, 20, true);
    v.setUint16(at + 8, 0x21, true);
    v.setUint32(at + 10, crc32(data), true);
    v.setUint32(at + 14, data.length, true);
    v.setUint32(at + 18, data.length, true);
    v.setUint16(at + 22, n.length, true);
  };
  v.setUint32(0, 0x04034b50, true);
  common(4);
  b.set(n, 30);
  b.set(data, local);
  const c = local + data.length;
  v.setUint32(c, 0x02014b50, true);
  v.setUint16(c + 4, 20, true);
  common(c + 6);
  b.set(n, c + 46);
  const e = c + central;
  v.setUint32(e, 0x06054b50, true);
  v.setUint16(e + 8, 1, true);
  v.setUint16(e + 10, 1, true);
  v.setUint32(e + 12, central, true);
  v.setUint32(e + 16, c, true);
  return b;
}

const NOT_ONE = "It isn't a preset file.";
const JSON_MAX = 16 << 20;

/** The first of these files in a zip, as text. */
async function unzipText(b: Uint8Array, names: string[]): Promise<string> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let end = b.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error(NOT_ONE);
  let at = v.getUint32(end + 16, true);
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    if (v.getUint32(at, true) !== 0x02014b50) break;
    const len = v.getUint16(at + 28, true);
    const name = new TextDecoder().decode(b.subarray(at + 46, at + 46 + len));
    if (names.includes(name)) {
      const from = v.getUint32(at + 42, true);
      const start = from + 30 + v.getUint16(from + 26, true) + v.getUint16(from + 28, true);
      const data = b.slice(start, start + v.getUint32(at + 20, true));
      if (v.getUint32(at + 24, true) > JSON_MAX) throw new Error("It is too large.");
      if (v.getUint16(at + 10, true) === 0) return new TextDecoder().decode(data);
      return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    }
    at += 46 + len + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  throw new Error(NOT_ONE);
}

export const packFile = (pack: PresetPack) => zipOne(pack.presets.length === 1 ? "preset.json" : "presets.json", new TextEncoder().encode(packJson(pack)));

export async function readPackFile(b: Uint8Array): Promise<PresetPack> {
  try {
    return parsePack(await unzipText(b, ["preset.json", "presets.json"]));
  } catch (err) {
    if (err instanceof RangeError || err instanceof SyntaxError || err instanceof TypeError) throw new Error(NOT_ONE);
    throw err;
  }
}

const plain = (name: string) => name.replace(/_/g, " ").trim();

/**
 * The preset with its models and IRs where this pedal has them, and those it doesn't have. `nam` and `ir`: the
 * pedal's slots.
 */
export function fitSlots(p: FilePreset, nam: (string | null)[], ir: (string | null)[]): { preset: StoredPreset; missing: string[] } {
  const missing: string[] = [];
  const values = p.values.map(([k, v]): [string, number] => [k, v]);
  for (const role of Object.keys(SLOT_KEYS) as SlotRole[]) {
    const from = p.slots[role];
    if (!from) continue;
    const key = SLOT_KEYS[role];
    const list = key.startsWith("amp") ? nam : ir;
    const same = (n: string | null | undefined) => n != null && plain(n) === plain(from.name);
    if (same(list[from.slot - 1])) continue;
    const at = list.findIndex(same);
    if (at < 0) {
      missing.push(plain(from.name));
      continue;
    }
    const entry = values.find(([k]) => k === key);
    if (entry) entry[1] = at;
    else values.push([key, at]);
  }
  return { preset: { name: p.name, values }, missing };
}

/** Where each preset goes: its own number if nothing is there, else the next empty one. null: no room for it. */
export function places(presets: FilePreset[], taken: (string | null)[]): (number | null)[] {
  const used = new Set(taken.flatMap((n, i) => (n ? [i + 1] : [])));
  const out = presets.map((p) => {
    if (p.number == null || used.has(p.number)) return null;
    used.add(p.number);
    return p.number;
  });
  return out.map((n) => {
    if (n != null) return n;
    for (let i = 1; i <= taken.length; i++) {
      if (used.has(i)) continue;
      used.add(i);
      return i;
    }
    return null;
  });
}
