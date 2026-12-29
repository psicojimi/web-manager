import { savedOnMac } from "../desktop/save";
// Copies of the presets with the NAM models and IRs they use, over USB: read out of the pedal's memory without loading
// them, saved as files, and put back into empty places only, so a copy never takes the place of anything.
import { logDebug } from "../ble/debugLog";
import { fitSlots, kindOf, nameImage, packFile, placeModels, places, readPackFile, ROLES, SLOT_KEYS, type FilePreset, type Heads, type PresetPack, type SlotName } from "../fw/presetFile";
import { entrySlot, USB_VALUE } from "../fw/fwSlots";
import { buildSector, crc32, parseFlashRead, parseImage, PRESET_HEAD, PRESET_SECTOR, presetOffset, readHead } from "../fw/presetImage";
import { checkSlotImage, readSlotHead, SLOT_HEAD, slotOffset, type SlotKind } from "../fw/slotImage";
import { findSlot, FOLDERS_MAX } from "../fw/folders";
import { askPedal, getFwState, newFolder, placePreset, presetTitle, readSlots, refreshFolders, refreshPresets, sendBytes } from "./fwStore";

export class Cancelled extends Error {}
export interface Job {
  /** 0…1 */
  progress: (done: number, label: string) => void;
  cancelled: () => boolean;
}

const connected = () => getFwState().connected;
const says = (err: unknown) => (err instanceof Error ? err.message : String(err));
const KIND_NAMES: Record<SlotKind, string> = { nam: "NAM model", ir: "IR" };

function check(job: Job) {
  if (job.cancelled()) throw new Cancelled();
}

// ───────────── reading ─────────────

async function readFlash(offset: number, length: number): Promise<Uint8Array> {
  for (let tries = 0; ; tries++) {
    const lines = await askPedal(`flashread ${offset} ${length}`, (l) => l.startsWith("flashread "));
    const b = lines.map((l) => parseFlashRead(l, offset, length)).find((x) => x != null);
    if (b) return b;
    if (lines.some((l) => l.startsWith("?"))) throw new Error("This firmware doesn't let the app read presets. Update the pedal, then try again.");
    if (tries) throw new Error("What the pedal sent came damaged. Try another cable or USB port.");
  }
}

const slotNames = (kind: SlotKind) => getFwState()[kind === "nam" ? "namSlots" : "irSlots"];
/** The value (fwSlots USB_VALUE) that means the last model or IR sent to the pedal's memory without saving it. */
const UNSAVED = USB_VALUE;
const VALUE_MAX = 200;

/** Copies these presets out of the pedal, with their models and IRs. */
export async function readPresets(numbers: number[], job: Job): Promise<PresetPack> {
  const { presets, version } = getFwState();
  const out: FilePreset[] = [];
  const images = new Map<string, Uint8Array>();
  /** What each slot holds, read once: its name in the file, or why it isn't there. */
  const read = new Map<string, SlotName | string>();

  const readSlot = async (kind: SlotKind, slot: number): Promise<SlotName | string> => {
    const what = KIND_NAMES[kind];
    const head = readSlotHead(kind, await readFlash(slotOffset(kind, slot), SLOT_HEAD));
    if (!head) return `Its ${what} slot ${slot} is empty.`;
    const image = await readFlash(slotOffset(kind, slot), SLOT_HEAD + head.length);
    if (!checkSlotImage(kind, image)) return `Its ${what} in slot ${slot} is damaged on the pedal.`;
    return { slot, name: head.name, file: nameImage(images, kind, head, image, numbers.length === 1) };
  };

  for (const [i, number] of numbers.entries()) {
    check(job);
    const label = `${number} · ${presetTitle(presets[number - 1] ?? "")}`;
    job.progress(i / numbers.length, label);
    const p = parseImage(await readFlash(presetOffset(number), PRESET_SECTOR));
    if (!p) continue;
    if (p.values.some(([, v]) => !Number.isFinite(v))) throw new Error(`Preset ${label} is damaged on the pedal.`);
    const values = new Map(p.values);
    const slots: FilePreset["slots"] = {};
    const notes: string[] = [];
    for (const role of ROLES) {
      const key = SLOT_KEYS[role];
      const second = role.endsWith("2");
      if (second && (values.get(`pos_${key.split("_")[0]}`) ?? -1) < -0.5) continue; // (not in the chain)
      const at = values.get(key) ?? 0;
      const kind = kindOf(role);
      if (at === UNSAVED) {
        notes.push(`Its ${KIND_NAMES[kind]} isn't saved in a slot.`);
        continue;
      }
      if (!Number.isInteger(at) || at < 0 || at > VALUE_MAX) continue;
      check(job);
      const id = `${kind}${at}`;
      if (!read.has(id)) read.set(id, await readSlot(kind, (entrySlot(at, VALUE_MAX) ?? 0) + 1));
      const got = read.get(id)!;
      if (typeof got === "string") notes.push(got);
      else slots[role] = got;
    }
    const where = findSlot(getFwState().folders, number);
    const folder = where && where.folder > 0 ? getFwState().folders![where.folder].name : undefined;
    out.push({ ...p, number, slots, notes, ...(where ? { folder, place: where.place + 1 } : {}) });
  }
  if (!out.length) throw new Error("There is no preset to copy.");
  return { exported: new Date().toISOString(), firmware: version, presets: out, images };
}

// ───────────── kept in this browser ─────────────

/** Copies that earlier versions made over Bluetooth, without the models and IRs. New ones go to files only. */
export function keptBackups(): PresetPack[] {
  try {
    const kept = JSON.parse(localStorage.getItem("os-web-backups") ?? "[]");
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
}

// ───────────── files ─────────────

function fileName(pack: PresetPack): string {
  if (pack.presets.length > 1) return `open-stomp-presets-${pack.exported.slice(0, 10)}.ospresets`;
  return `${presetTitle(pack.presets[0].name).replace(/[^\w -]/g, "").trim() || "preset"}.ospreset`;
}

/** Shares the file on a phone (Save to Files is there), or downloads it. */
export async function saveFile(pack: PresetPack): Promise<void> {
  const name = fileName(pack);
  const file = new File([packFile(pack)], name, { type: "application/octet-stream" });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return; // (closed by the person)
    }
  }
  if (savedOnMac(name, file)) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

export const openFile = async (file: File) => readPackFile(new Uint8Array(await file.arrayBuffer()));

// ───────────── putting back ─────────────

export interface Placed {
  from: FilePreset;
  /** null: every place is taken. */
  to: number | null;
}

export const planImport = (presets: FilePreset[]): Placed[] => {
  const to = places(presets, getFwState().presets);
  return presets.map((from, i) => ({ from, to: to[i] }));
};

/** What the pedal's slots hold now, to find the models and IRs it has already. */
export async function readHeads(pack: PresetPack): Promise<Heads> {
  const heads: Heads = { nam: [], ir: [] };
  if (!pack.images?.size) return heads;
  await readSlots();
  for (const kind of ["nam", "ir"] as const) {
    for (const [i, name] of slotNames(kind).entries()) {
      const head = name == null ? null : readSlotHead(kind, await readFlash(slotOffset(kind, i + 1), SLOT_HEAD));
      heads[kind].push(name == null ? null : (head ?? { crc: -1, length: -1 })); // (used, whatever it is)
    }
  }
  return heads;
}

/** Sends a command with its bytes; once more if they came damaged, or the pedal fell silent. */
async function put(command: string, data: Uint8Array) {
  const once = async () => {
    const lines = await sendBytes(command, data);
    if (!lines.some((l) => l.startsWith("ok"))) throw new Error("This firmware can't take presets from the app. Update the pedal, then try again.");
  };
  try {
    await once();
  } catch (err) {
    if (!connected() || !/crc$|timed? ?out/.test(says(err))) throw err;
    logDebug("PRESET", `${command}: ${says(err)}; again`);
    await once();
  }
}

/** Saves a model or IR in an empty slot. The Amp and the Cab go on with theirs. */
async function writeModel(kind: SlotKind, slot: number, image: Uint8Array) {
  if (readSlotHead(kind, await readFlash(slotOffset(kind, slot), SLOT_HEAD))) throw new Error(`${KIND_NAMES[kind]} slot ${slot} isn't empty any more.`);
  await put(`upload ${image.length} ${crc32(image)} keep`, image);
  await askPedal(`save ${slot} keep`);
}

async function writePreset(n: number, sector: Uint8Array) {
  if (readHead(await readFlash(presetOffset(n), PRESET_HEAD))) throw new Error(`Slot ${n} isn't empty any more.`);
  await put(`datawrite ${presetOffset(n)} ${sector.length} ${crc32(sector)}`, sector);
}

export interface ImportResult {
  done: number;
  notes: string[];
}

const KEEPS_PICK_BUILD = 139;

/** An imported preset to the folder it was in (made if there is none of that name), or in General to its place if that
 * one is empty. A pedal without folders leaves it where it is. */
async function backToPlace(slot: number, folder?: string, place?: number): Promise<string | null> {
  if (!getFwState().folders) return null;
  await refreshFolders(); // (the pedal looks at its slots, and so knows the one just written)
  let folders = getFwState().folders;
  if (!folders) return null;
  if (!folder) {
    if (place && !folders[0].places[place - 1]) await placePreset(slot, 0, place);
    return null;
  }
  let f = folders.findIndex((x, i) => i > 0 && x.name === folder);
  if (f < 0) {
    if (folders.length >= FOLDERS_MAX || !(await newFolder(folder))) return `there is no room for its folder “${folder}”: it is in General.`;
    folders = getFwState().folders!;
    f = folders.findIndex((x, i) => i > 0 && x.name === folder);
  }
  if (f > 0) await placePreset(slot, f);
  return null;
}

/** Puts the models and IRs, then the presets, in their places. Stops at the first that fails; what is done stays. */
export async function importPresets(pack: PresetPack, list: Placed[], heads: Heads, job: Job): Promise<ImportResult> {
  const todo = list.filter((p): p is Placed & { to: number } => p.to != null);
  const images = pack.images ?? new Map<string, Uint8Array>();
  const { models, left } = placeModels(todo.map((p) => p.from), images, heads);
  if (left.length) throw new Error(noRoom(left));
  const build = Number(/build (\d+)/.exec(getFwState().version ?? "")?.[1] ?? KEEPS_PICK_BUILD);
  const fresh = [...models].filter(([, m]) => !m.there);
  if (fresh.length && build < KEEPS_PICK_BUILD) throw new Error("Update the pedal first: its firmware can't take models and IRs from a preset file.");
  const names = { nam: slotNames("nam"), ir: slotNames("ir") };
  // (made before anything is written, in case one can't be)
  const ready = todo.map(({ from, to }) => {
    const { preset, missing } = fitSlots(from, models, names);
    return { to, label: `${to} · ${presetTitle(from.name)}`, sector: buildSector(preset), missing, folder: from.folder, place: from.place };
  });

  const result: ImportResult = { done: 0, notes: [] };
  const total = fresh.length + ready.length;
  let step = 0;
  try {
    for (const [file, m] of fresh) {
      check(job);
      job.progress(step++ / total, `${KIND_NAMES[m.kind]} “${m.name}”`);
      await writeModel(m.kind, m.slot, images.get(file)!);
    }
    // (by their places, so that a folder gets its presets in their order)
    for (const { to, label, sector, missing, folder, place } of [...ready].sort((a, b) => (a.place ?? 999) - (b.place ?? 999))) {
      check(job);
      job.progress(step++ / total, label);
      await writePreset(to, sector);
      result.done += 1;
      const note = await backToPlace(to, folder, place);
      if (note) result.notes.push(`${label}: ${note}`);
      if (missing.length) result.notes.push(`${label}: this pedal doesn't have ${missing.map((m) => `“${m}”`).join(" or ")}. Pick another model or IR in it.`);
    }
  } catch (err) {
    result.notes.push(err instanceof Cancelled ? "Stopped." : `Stopped: ${says(err)}`);
  } finally {
    await refreshPresets();
    if (fresh.length) await readSlots();
  }
  return result;
}

export const noRoom = (left: string[]) => `There is no empty slot for ${left.map((n) => `“${n}”`).join(", ")}. Delete some NAM models or IRs on the pedal first, or import fewer presets.`;
