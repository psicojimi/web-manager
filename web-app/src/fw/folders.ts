// The pedal's preset folders (firmware build 193, drivers/folders.h). Presets stay in their slots; a folder is a list
// of places holding slot numbers (1-based). Folder 0, General, has places that may be empty.

export interface Folder {
  name: string;
  places: (number | null)[];
}

export const FOLDERS_BUILD = 193;
export const FOLDER_NAME_MAX = 23;
export const FOLDERS_MAX = 16;

export const hasFolders = (version: string | null | undefined) => Number(/build (\d+)/.exec(version ?? "")?.[1] ?? 0) >= FOLDERS_BUILD;

/** `folders`: a line a folder, "folder <n> <items> <name>": slots, a-b a run, _k k empty places, - none. */
export function parseFolders(lines: string[]): Folder[] | null {
  const out: Folder[] = [];
  for (const line of lines) {
    const m = /^folder (\d+) (\S+) (.*)$/.exec(line.trim());
    if (!m) continue;
    const places: (number | null)[] = [];
    for (const item of m[2] === "-" ? [] : m[2].split(",")) {
      const hole = /^_(\d+)$/.exec(item);
      const run = /^(\d+)(?:-(\d+))?$/.exec(item);
      if (hole) for (let i = 0; i < Number(hole[1]) && places.length < 300; i++) places.push(null);
      else if (run) for (let s = Number(run[1]); s <= Number(run[2] ?? run[1]) && places.length < 300; s++) places.push(s);
      else return null;
    }
    out[Number(m[1])] = { name: m[3], places };
  }
  return out.length && out.every(Boolean) && lines.some((l) => l.startsWith("ok folders")) ? out : null;
}

/** Where the preset in this slot (1-based) is: its folder, and its place there (0-based). */
export function findSlot(folders: Folder[] | null, slot: number): { folder: number; place: number } | null {
  for (const [folder, f] of (folders ?? []).entries()) {
    const place = f.places.indexOf(slot);
    if (place >= 0) return { folder, place };
  }
  return null;
}

/** An empty slot (1-based) for a new preset: `want` if it is one. */
export function freeSlot(presets: (string | null)[], want?: number): number | null {
  if (want && want <= presets.length && !presets[want - 1]) return want;
  const i = presets.findIndex((p) => !p);
  return i < 0 ? null : i + 1;
}
