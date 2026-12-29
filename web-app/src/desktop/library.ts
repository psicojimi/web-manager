/**
 * The Mac's Library: the pedal's NAM / IR slots, effect modules and data backups, through the engine's own commands
 * (the desktop Manager's). What it shows is read from the engine while the page is open.
 */
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "./tauri";

export type Kind = "nam" | "ir";

export interface FsEntry {
  key: string;
  first: number;
  second: number;
}

export interface Module {
  num: number;
  id: string;
  name: string;
  ver: number;
  where: "factory" | "installed" | "hidden" | "replaced";
}

export interface Pedal {
  connected: boolean;
  transport: string | null;
  version: string | null;
  namSlots: (string | null)[];
  irSlots: (string | null)[];
  slotsStale?: boolean;
  namLight: (boolean | null)[];
  modules: Module[] | null;
  busy: string | null;
  progress: [number, number] | null;
  cancellable: boolean;
  message: { text: string; error: boolean } | null;
  packPreview: {
    paths: string[];
    renames: Record<string, string>;
    items: { display: string; kind: Kind; action: "save" | "skip" | "dup" | "full"; slot: number | null }[];
    notes: string[];
  } | null;
  restartNeeded: boolean;
  settings: Record<string, number>;
  keys: string[];
  fsMap: (FsEntry | null)[] | null;
  themeColors: { name: string; colors: [string, string | null][] } | null;
}

export const NO_PEDAL: Pedal = {
  connected: false,
  transport: null,
  version: null,
  namSlots: [],
  irSlots: [],
  namLight: [],
  modules: null,
  busy: null,
  progress: null,
  cancellable: false,
  message: null,
  packPreview: null,
  restartNeeded: false,
  settings: {},
  keys: [],
  fsMap: null,
  themeColors: null,
};

let state: Pedal = NO_PEDAL;
let said = "";
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

async function read() {
  const next = (await invoke<{ state: Pedal }>("fw_snapshot")).state;
  const text = JSON.stringify(next);
  if (text === said) return;
  said = text;
  state = next;
  listeners.forEach((l) => l());
}

export function usePedal(): Pedal {
  useEffect(() => {
    void read();
    const id = setInterval(() => void read(), 400);
    return () => clearInterval(id);
  }, []);
  return useSyncExternalStore(subscribe, () => state);
}

export const job = (j: { type: string } & Record<string, unknown>) => invoke("fw_job", { job: j }).then(read);
export const cancelJob = () => invoke("fw_cancel");

/** The system's file chooser; [] when it was closed. */
export async function pick(extensions: string[], multiple = false, directory = false): Promise<string[]> {
  const got = await invoke<string | string[] | null>("plugin:dialog|open", {
    options: { multiple, directory, filters: directory ? undefined : [{ name: extensions.join(", "), extensions }] },
  });
  return got == null ? [] : Array.isArray(got) ? got : [got];
}

export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** What files dropped on the window are: effect modules, or models and packs (a folder counts as a pack). */
export function sortDrop(paths: string[]): { effects: string[]; models: string[] } {
  const effects = paths.filter((p) => /\.osfx$/i.test(p));
  return { effects, models: paths.filter((p) => !effects.includes(p)) };
}

export function buildOf(version: string | null): number {
  return Number(/build (\d+)/.exec(version ?? "")?.[1] ?? 0);
}

/** Why the pedal's data can't be backed up (build 66) or put back (67) now, or null. */
export function dataBlocked(p: Pedal, build: 66 | 67): string | null {
  if (!p.connected) return "Connect the pedal with Open Stomp over USB.";
  if (p.transport !== "usb") return "This needs the USB cable. It isn't possible over Bluetooth.";
  if (buildOf(p.version) < build) return `This needs Open Stomp build ${build} or later.`;
  return null;
}

/**
 * A file picked for a block, into the first empty slot (nothing is overwritten): the slot, or null when no file was
 * chosen. Throws why not.
 */
export async function importForBlock(kind: Kind, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<number | null> {
  const [path] = await pick(kind === "nam" ? ["nam"] : ["wav"]);
  if (!path) return null;
  const name = await invoke<string>("fw_import_name", { kind, path });
  const look = async () => (await invoke<{ state: Pedal }>("fw_snapshot")).state;
  const slots = (p: Pedal) => (kind === "nam" ? p.namSlots : p.irSlots);
  // (the list kept from before could name a taken slot as free)
  await invoke("fw_job", { job: { type: "slots" } });
  let now = await look();
  for (let i = 0; i < 60 && now.slotsStale; i++) {
    await sleep(500);
    now = await look();
  }
  if (now.slotsStale) throw "Couldn't read the slots.";
  const slot = slots(now).indexOf(null);
  if (slot < 0) throw "No free slot: make room in Library.";
  await invoke("fw_job", { job: { type: "clearMessage" } });
  await invoke("fw_job", { job: { type: "import", kind, slot, path, name } });
  for (let i = 0; i < 600; i++) {
    await sleep(500);
    const p = await look();
    if (p.busy) continue;
    if (p.message?.error) throw p.message.text;
    if (slots(p)[slot]) return slot;
    if (!p.connected) break;
  }
  throw "The import didn't finish.";
}
