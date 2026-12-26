// Preset files, the same as the desktop Manager's (app/src-tauri/src/fw_presets.rs): a zip with preset.json (.ospreset) or
// presets.json (.ospresets), and the NAM models and IRs the presets use, each once.
import { slotEntry } from "./fwSlots";
import type { StoredPreset } from "./presetImage";
import { checkSlotImage, type SlotHead, type SlotKind } from "./slotImage";
import { unzip, zip, type Files } from "./zip";

/** A model or IR that a preset uses: its slot (1…200) on the pedal it came from, and its name there. */
export interface SlotName {
  slot: number;
  name: string;
  /** Its image in the pack. Copies made over Bluetooth, before, have the name only. */
  file?: string;
}
export const SLOT_KEYS = { nam: "amp_model", ir: "cab_ir", nam2: "amp2_model", ir2: "cab2_ir" } as const;
export type SlotRole = keyof typeof SLOT_KEYS;
export const ROLES = Object.keys(SLOT_KEYS) as SlotRole[];
export const kindOf = (role: SlotRole): SlotKind => (role.startsWith("nam") ? "nam" : "ir");

export interface FilePreset extends StoredPreset {
  /** Its number on the pedal it came from. */
  number: number | null;
  /** Its folder on that pedal (build 193; none for General), and its place there (1-based). */
  folder?: string;
  place?: number;
  slots: Partial<Record<SlotRole, SlotName>>;
  /** What isn't in the file, and why. */
  notes?: string[];
}

export interface PresetPack {
  exported: string;
  firmware: string | null;
  presets: FilePreset[];
  /** The models and IRs, by their names in the file. */
  images?: Files;
}

/** The name of a model or IR in the file: one that is there already under it, and isn't the same, gets the next. */
export function nameImage(images: Files, kind: SlotKind, head: SlotHead, image: Uint8Array, single: boolean): string {
  const base = single ? kind : `slots/${kind}-${hex(head.crc)}`;
  const same = (b: Uint8Array) => b.length === image.length && b.every((x, i) => x === image[i]);
  for (let i = 1; ; i++) {
    const file = `${base}${i > 1 ? i : ""}.osslot`;
    const there = images.get(file);
    if (!there || same(there)) {
      images.set(file, image);
      return file;
    }
  }
}

const hex = (crc: number) => crc.toString(16).padStart(8, "0");

export function packFile(pack: PresetPack): Uint8Array<ArrayBuffer> {
  const { exported, firmware, presets, images = new Map() } = pack;
  const one = ({ number, folder, place, name, values, slots, notes = [] }: FilePreset) => {
    const refs = ROLES.map((role) => {
      const s = slots[role];
      const image = s?.file && images.get(s.file);
      const head = image && checkSlotImage(kindOf(role), image);
      return [role, s && head ? { file: s.file, name: s.name, payloadCrc: hex(head.crc), payloadLen: head.length, slot: s.slot } : undefined] as const;
    });
    const named = ROLES.filter((role) => slots[role] && !slots[role].file);
    return {
      number,
      ...(folder ? { folder } : {}),
      ...(place ? { place } : {}),
      name,
      values,
      nam: null,
      ir: null,
      ...Object.fromEntries(refs.filter(([, r]) => r)),
      ...(named.length ? { names: Object.fromEntries(named.map((role) => [role, slots[role]])) } : {}),
      notes: named.length ? [...notes, "Its NAM models and IRs aren't in this file, only their names."] : notes,
    };
  };
  const head = { format: 1, exported, firmware };
  const single = presets.length === 1;
  const json = JSON.stringify(single ? { ...head, ...one(presets[0]) } : { ...head, presets: presets.map(one) });
  return zip(new Map([[single ? "preset.json" : "presets.json", new TextEncoder().encode(json)], ...images]));
}

const NAME = /^[\x20-\x7e]{0,23}$/;
const KEY = /^[\x21-\x7e]{1,15}$/;
const NOT_ONE = "It isn't a preset file.";

/** Reads a file and checks everything in it; throws what is wrong. */
export async function readPackFile(b: Uint8Array): Promise<PresetPack> {
  try {
    const files = await unzip(b);
    const json = files?.get("preset.json") ?? files?.get("presets.json");
    if (!files || !json) throw new Error(NOT_ONE);
    return parsePack(new TextDecoder().decode(json), files);
  } catch (err) {
    if (err instanceof RangeError || err instanceof SyntaxError || err instanceof TypeError) throw new Error(NOT_ONE);
    throw err;
  }
}

function parsePack(json: string, files: Files): PresetPack {
  const d = JSON.parse(json);
  if (d?.format !== 1) throw new Error("It comes from a newer version.");
  const list: unknown = Array.isArray(d.presets) ? d.presets : [d];
  if (!Array.isArray(list) || !list.length || list.length > 300) throw new Error("It holds no presets.");
  const images: Files = new Map();
  const presets = list.map((p): FilePreset => {
    const ok =
      typeof p?.name === "string" &&
      NAME.test(p.name) &&
      Array.isArray(p.values) &&
      p.values.length <= 200 &&
      p.values.every((v: unknown) => Array.isArray(v) && typeof v[0] === "string" && KEY.test(v[0]) && Number.isFinite(v[1]));
    if (!ok) throw new Error(`A preset in it is damaged${typeof p?.name === "string" ? ` (${p.name})` : ""}.`);
    const slots: FilePreset["slots"] = {};
    for (const role of ROLES) {
      const from = p[role] ?? p.names?.[role];
      if (!from || typeof from.name !== "string" || !Number.isInteger(from.slot)) continue;
      slots[role] = { slot: from.slot, name: from.name };
      if (typeof from.file !== "string") continue;
      const image = files.get(from.file);
      const head = image && checkSlotImage(kindOf(role), image);
      if (!head || hex(head.crc) !== from.payloadCrc) throw new Error(`“${from.name}”, which “${p.name}” uses, is damaged or missing in it.`);
      images.set(from.file, image);
      slots[role].file = from.file;
    }
    const number = Number.isInteger(p.number) && p.number >= 1 && p.number <= 300 ? p.number : null;
    const folder = typeof p.folder === "string" && /^[\x20-\x7e]{1,23}$/.test(p.folder) ? p.folder : undefined;
    const place = Number.isInteger(p.place) && p.place >= 1 && p.place <= 300 ? p.place : undefined;
    return { number, name: p.name, values: p.values, slots, ...(folder ? { folder } : {}), ...(place ? { place } : {}) };
  });
  return { exported: String(d.exported ?? ""), firmware: typeof d.firmware === "string" ? d.firmware : null, presets, images };
}

// ───────────── on another pedal ─────────────

const plain = (name: string) => name.replace(/_/g, " ").trim();

/** Where a file's models and IRs go: `slot` 1…200; `there`: the pedal has it in that slot already. */
export type Models = Map<string, { kind: SlotKind; name: string; slot: number; there: boolean }>;
/** What a pedal's slots hold; null: empty. */
export type Heads = Record<SlotKind, (Pick<SlotHead, "crc" | "length"> | null)[]>;

/** A slot that already holds the same model, else the next empty one. `left`: those with no room. */
export function placeModels(presets: FilePreset[], images: Files, heads: Heads): { models: Models; left: string[] } {
  const models: Models = new Map();
  const left: string[] = [];
  const taken = { nam: heads.nam.map(Boolean), ir: heads.ir.map(Boolean) };
  const seen = new Set<string>();
  for (const p of presets)
    for (const role of ROLES) {
      const file = p.slots[role]?.file;
      if (!file || seen.has(file)) continue;
      seen.add(file);
      const kind = kindOf(role);
      const head = checkSlotImage(kind, images.get(file)!)!;
      const same = heads[kind].findIndex((h) => h?.crc === head.crc && h.length === head.length);
      const at = same >= 0 ? same : taken[kind].indexOf(false);
      if (at < 0) left.push(plain(head.name));
      else {
        taken[kind][at] = true;
        models.set(file, { kind, name: head.name, slot: at + 1, there: same >= 0 });
      }
    }
  return { models, left };
}

/** The preset with its models and IRs where this pedal has them, and the names of those it doesn't have. */
export function fitSlots(p: FilePreset, models: Models, names: Record<SlotKind, (string | null)[]>): { preset: StoredPreset; missing: string[] } {
  const missing: string[] = [];
  const values = p.values.map(([k, v]): [string, number] => [k, v]);
  for (const role of ROLES) {
    const from = p.slots[role];
    if (!from) continue;
    const key = SLOT_KEYS[role];
    const list = names[kindOf(role)];
    const same = (n: string | null | undefined) => n != null && plain(n) === plain(from.name);
    let to = from.file ? models.get(from.file)?.slot : same(list[from.slot - 1]) ? from.slot : list.findIndex(same) + 1;
    if (!to) {
      missing.push(plain(from.name));
      continue;
    }
    // (the picker's value; a scene's own value follows if it was the same slot)
    to = slotEntry(to - 1);
    const own = values.find(([k]) => k === key);
    for (const v of values) if (/^[2-4]/.test(v[0]) && v[0].slice(1) === key && v[1] === slotEntry(from.slot - 1)) v[1] = to;
    if (own) own[1] = to;
    else if (to) values.push([key, to]);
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
