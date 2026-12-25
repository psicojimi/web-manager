// Copies of the presets: read out of the pedal's memory without loading them, kept here and in files, and put back into
// empty places only, so a copy never takes the place of a preset.
import { logDebug } from "../ble/debugLog";
import { encode, isSlotBlock } from "../fw/fwParams";
import { fitSlots, packFile, places, readPackFile, SLOT_KEYS, type FilePreset, type PresetPack, type SlotRole } from "../fw/presetFile";
import { buildImage, parseFlash, parseImage, PRESET_HEAD, presetOffset, readHead, type StoredPreset } from "../fw/presetImage";
import { chainSteps, differences, sceneSteps, takeApart } from "../fw/presetWrite";
import { chainOf, presetValues, type Step } from "../fw/soundPlan";
import { askPedal, getFwState, presetTitle, refreshPresets, reportedFields, startOver } from "./fwStore";

export class Cancelled extends Error {}
export interface Job {
  /** 0…1 */
  progress: (done: number, label: string) => void;
  cancelled: () => boolean;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const connected = () => getFwState().connected;

function check(job: Job) {
  if (job.cancelled()) throw new Cancelled();
}

// ───────────── reading ─────────────

/** Presets already read, by checksum: one that hasn't changed since takes three short reads instead of a hundred. */
const IMAGES_KEY = "os-web-preset-images";

function keptImages(): Record<string, StoredPreset> {
  try {
    return JSON.parse(localStorage.getItem(IMAGES_KEY) ?? "null") ?? {};
  } catch {
    return {};
  }
}

function keep(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // no room, or storage is off
  }
}

async function readBytes(from: number, length: number, onPart: (done: number) => void, job: Job): Promise<Uint8Array> {
  const out = new Uint8Array(Math.ceil(length / 16) * 16);
  for (let at = 0; at < length; at += 16) {
    check(job);
    let part: Uint8Array | null = null;
    for (let tries = 0; !part; tries++) {
      try {
        const lines = await askPedal(`flash ${from + at}`, (l) => l.startsWith("flash id"), true);
        part = lines.map((l) => parseFlash(l, from + at)).find((x) => x != null) ?? null;
      } catch (err) {
        if (!connected() || tries >= 2) throw err;
      }
      if (!part && tries >= 2) throw new Error("This firmware doesn't let the app read presets. Update the pedal, then try again.");
    }
    out.set(part, at);
    onPart(Math.min(1, (at + 16) / length));
  }
  return out.subarray(0, length);
}

/** Preset `n` as it is stored; null: none there. `images`: the ones already read. */
async function readPreset(n: number, images: Record<string, StoredPreset>, onPart: (done: number) => void, job: Job): Promise<StoredPreset | null> {
  for (let tries = 0; tries < 2; tries++) {
    const start = await readBytes(presetOffset(n), PRESET_HEAD, () => {}, job);
    const head = readHead(start);
    if (!head) return null;
    const id = `${head.crc}:${head.length}`;
    if (images[id]) return images[id];
    const rest = await readBytes(presetOffset(n) + 32, head.length - 32, onPart, job);
    const whole = new Uint8Array(head.length);
    whole.set(start.subarray(0, 32));
    whole.set(rest, 32);
    const p = parseImage(whole);
    if (p) return (images[id] = p);
    logDebug("PRESET", `preset ${n}: the checksum doesn't match`); // (saved again while it was read)
  }
  throw new Error(`Preset ${n} couldn't be read whole.`);
}

function slotNames(p: StoredPreset): FilePreset["slots"] {
  const { namSlots, irSlots } = getFwState();
  const values = new Map(p.values);
  const { order } = chainOf(values);
  const out: FilePreset["slots"] = {};
  for (const role of Object.keys(SLOT_KEYS) as SlotRole[]) {
    const key = SLOT_KEYS[role];
    const block = key.split("_")[0];
    if (!order.some((id) => isSlotBlock(id) && id === block)) continue;
    const at = values.get(key) ?? 0;
    const name = (key.startsWith("amp") ? namSlots : irSlots)[at];
    if (name) out[role] = { slot: at + 1, name };
  }
  return out;
}

/** Copies these presets out of the pedal. */
export async function readPresets(numbers: number[], job: Job): Promise<PresetPack> {
  const { presets, version } = getFwState();
  const images = keptImages();
  const out: FilePreset[] = [];
  for (const [i, n] of numbers.entries()) {
    const label = `${n} · ${presetTitle(presets[n - 1] ?? "")}`;
    job.progress(i / numbers.length, label);
    const p = await readPreset(n, images, (part) => job.progress((i + part) / numbers.length, label), job);
    keep(IMAGES_KEY, images); // (if it stops, the next time goes on from here)
    if (p) out.push({ ...p, number: n, slots: slotNames(p) });
  }
  if (!out.length) throw new Error("There is no preset to copy.");
  return { exported: new Date().toISOString(), firmware: version, presets: out };
}

// ───────────── kept on this device ─────────────

const KEPT_KEY = "os-web-backups";
const KEPT_MAX = 3;

export function keptBackups(): PresetPack[] {
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT_KEY) ?? "[]");
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
}

/** Keeps a copy of all the presets here; false: there is no room. */
export function keepBackup(pack: PresetPack): boolean {
  const all = [pack, ...keptBackups()].slice(0, KEPT_MAX);
  const images = Object.fromEntries(pack.presets.map((p) => {
    const head = readHead(buildImage(p))!;
    return [`${head.crc}:${head.length}`, { name: p.name, values: p.values }];
  }));
  keep(IMAGES_KEY, images); // (without the presets that aren't there any more)
  while (all.length) {
    if (keep(KEPT_KEY, all)) return true;
    if (all.length === 1) return false;
    all.pop();
  }
  return false;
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

const says = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Until the pedal reports it, or `ms` go by. */
async function reports(test: (f: Record<string, string>) => boolean, ms = 3000) {
  for (const end = Date.now() + ms; Date.now() < end && !test(reportedFields()); ) await wait(50);
}

/** The pedal reports every 200 ms, what is new in parts: this long without anything new, and it has all come. */
const SETTLE_MS = 700;

async function settled() {
  const now = () => JSON.stringify([...presetValues(reportedFields())]);
  let last = now();
  let since = Date.now();
  for (const end = since + 6000; Date.now() < end && Date.now() - since < SETTLE_MS; ) {
    await wait(100);
    const next = now();
    if (next !== last) [last, since] = [next, Date.now()];
  }
}

async function send(line: string) {
  try {
    await askPedal(line);
  } catch (err) {
    if (!connected()) throw err;
    logDebug("PRESET", `${line}: ${says(err)}`); // (a value this firmware doesn't know: reading it back tells)
  }
}
const sendStep = (s: Step) => send("key" in s ? `${s.key} ${encode(s.value)}` : `chain ${s.chain}`);

/** Makes a preset in the empty place `n`; what came out different, if anything did. */
async function writePreset(n: number, want: StoredPreset, onPart: (done: number) => void, job: Job): Promise<string[]> {
  const parts = takeApart(want);
  const made = await askPedal(`preset_new ${n} ${parts.free ? "free" : "fixed"}`); // (the pedal refuses if something is there)
  if (!made.some((l) => l.startsWith("ok"))) throw new Error("This firmware can't make new presets from the app. Update the pedal, then try again.");
  try {
    await reports((f) => f.preset === String(n));
    for (const s of chainSteps(parts)) await sendStep(s);
    await settled();

    const scenes = sceneSteps(parts, presetValues(reportedFields()));
    const total = scenes.reduce((sum, s) => sum + s.steps.length, parts.maps.length) || 1;
    let done = 0;
    const step = async (run: () => Promise<void>) => {
      check(job);
      await run();
      onPart((0.8 * ++done) / total);
    };
    for (const { scene, steps } of scenes) {
      if (scene === 1) for (const m of parts.maps) await step(() => send(m));
      else {
        await send(`scene ${scene}`);
        await reports((f) => f.scene === String(scene));
      }
      const types = steps.filter((s) => "key" in s && s.key.endsWith("_type"));
      for (const s of types) await step(() => sendStep(s));
      if (types.length) await wait(100); // (the pedal puts those blocks' knobs at their defaults first)
      for (const s of steps) if (!types.includes(s)) await step(() => sendStep(s));
    }
    if (scenes.length > 1) {
      await send("scene 1");
      await reports((f) => f.scene === "1");
    }
    await askPedal(`preset_save ${n} ${want.name}`);
    const got = await readPreset(n, {}, (part) => onPart(0.8 + 0.2 * part), job);
    return got ? differences(want, got) : ["all"];
  } catch (err) {
    // (its own, unfinished)
    if (connected()) await askPedal(`preset_delete ${n}`).catch(() => {});
    throw err;
  }
}

export interface ImportResult {
  done: number;
  /** For each preset that isn't exactly the copy: what to know about it. */
  notes: string[];
}

/** Puts the presets in their places. Stops at the first that fails; the ones before it stay. */
export async function importPresets(list: Placed[], job: Job): Promise<ImportResult> {
  const { namSlots, irSlots } = getFwState();
  const todo = list.filter((p): p is Placed & { to: number } => p.to != null);
  const result: ImportResult = { done: 0, notes: [] };
  startOver();
  try {
    for (const [i, { from, to }] of todo.entries()) {
      check(job);
      const label = `${to} · ${presetTitle(from.name)}`;
      job.progress(i / todo.length, label);
      const { preset, missing } = fitSlots(from, namSlots, irSlots);
      const off = await writePreset(to, preset, (part) => job.progress((i + part) / todo.length, label), job);
      result.done += 1;
      if (missing.length) result.notes.push(`${label}: this pedal doesn't have ${missing.map((m) => `“${m}”`).join(" or ")}. Pick another model or IR in it.`);
      if (off.length) {
        logDebug("PRESET", `${label}: different: ${off.join(", ")}`);
        result.notes.push(`${label}: ${off.length === 1 ? "one value" : `${off.length} values`} came out different (${off.slice(0, 4).join(", ")}${off.length > 4 ? "…" : ""}).`);
      }
    }
  } catch (err) {
    if (!(err instanceof Cancelled)) result.notes.push(`Stopped: ${says(err)}`);
    else result.notes.push("Stopped.");
    if (!connected() && result.done < todo.length) result.notes.push(`Preset ${todo[result.done].to} may be unfinished: delete it once the pedal is back.`);
  } finally {
    startOver();
    await refreshPresets();
  }
  return result;
}
