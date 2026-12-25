// The effect modules' list, kept in the browser. The pedal tells one checksum for the whole list (fxlist's sum=, commands.h
// fx_sum) and nothing about what changed. The same sum is worked out here, so after an install or a delete the kept
// modules are put back together around the few that were read again, and used only if the sum says it is right.

const WHERE = ["factory", "installed", "hidden", "replaced"];

/** One module as `fx_sum` hashes it, or null: a line that can't be hashed like the pedal does. */
function hashBytes(raw: string): number[] | null {
  const kv = new Map<string, string>();
  for (const tok of raw.trim().split(/\s+/).slice(1)) {
    const eq = tok.indexOf("=");
    if (eq > 0) kv.set(tok.slice(0, eq), tok.slice(eq + 1));
  }
  const out: number[] = [];
  let ok = true;
  const u32 = (v: number) => {
    if (!Number.isFinite(v)) ok = false;
    for (let i = 0; i < 4; i++) out.push((v >>> (8 * i)) & 255);
  };
  const text = (s = "") => {
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "%") {
        out.push(Number.parseInt(s.slice(i + 1, i + 3), 16) & 255);
        i += 2;
      } else out.push(s.charCodeAt(i) & 255);
    }
    u32(0);
  };
  const f32 = new Float32Array(1);
  const bits = new Uint32Array(f32.buffer);
  const float = (s: string) => {
    f32[0] = Number.parseFloat(s);
    if (Number.isNaN(f32[0])) ok = false;
    u32(bits[0]);
  };
  const int = (k: string) => u32(Number.parseInt(kv.get(k) ?? "", 10));

  int("num");
  int("val");
  int("kind");
  const where = WHERE.indexOf(kv.get("where") ?? "");
  if (where < 0) return null;
  u32(where);
  for (const k of ["flags", "ver", "size", "cost"]) int(k);
  for (const k of ["id", "name", "author"]) text(kv.get(k));
  const knobs = Number.parseInt(kv.get("knobs") ?? "", 10);
  u32(knobs);
  for (let k = 0; k < knobs; k++) {
    const p = kv.get(`k${k}`)?.split(",");
    if (!p || p.length < 6) return null;
    text(p[0]);
    for (const v of p.slice(1, 4)) float(v);
    u32(Number.parseInt(p[4], 10));
    u32(Number.parseInt(p[5], 10));
    const labels = p[6] ? p[6].split(";") : [];
    u32(labels.length);
    labels.forEach(text);
  }
  return ok ? out : null;
}

const known = new Map<string, number[] | null>();
const bytesOf = (raw: string) => {
  if (!known.has(raw)) known.set(raw, hashBytes(raw));
  return known.get(raw)!;
};

/** The pedal's checksum of a list of `fxinfo` lines (null: it can't be worked out). */
export function fxSum(raws: string[]): string | null {
  let h = 2166136261;
  const add = (b: number) => {
    h = Math.imul(h ^ b, 16777619);
  };
  for (let i = 0; i < 4; i++) add((raws.length >>> (8 * i)) & 255);
  for (const raw of raws) {
    const bytes = bytesOf(raw);
    if (!bytes) return null;
    bytes.forEach(add);
  }
  return String(h >>> 0);
}

/** A line without its place in the list, which an install or a delete before it moves. */
const body = (raw: string) => raw.replace(/ i=\d+/, "");
const placed = (raw: string, i: number) => raw.replace(/ i=\d+/, ` i=${i}`);
const isInstalled = (raw: string) => raw.includes(" where=installed");

/**
 * The new list as far as `read` (the lines read from the pedal, by place) and the kept list tell. Modules in both lists
 * tie them together; between two ties the kept ones fill the gap if exactly as many are missing. `probe`: a place in a
 * gap that doesn't add up.
 */
function fill(read: (string | null)[], old: string[]): { list: (string | null)[]; probe: number | null } {
  const at = new Map(old.map((raw, i) => [body(raw), i]));
  const list = [...read];
  let probe: number | null = null;
  let from = -1;
  let oldFrom = -1;
  for (let i = 0; i <= read.length; i++) {
    const line = i < read.length ? read[i] : null;
    const tie = i === read.length ? old.length : line ? at.get(body(line)) : undefined;
    if (tie == null || tie <= oldFrom) continue;
    const holes = [];
    for (let j = from + 1; j < i; j++) if (!read[j]) holes.push(j);
    if (holes.length === tie - oldFrom - 1) holes.forEach((j, k) => (list[j] = placed(old[oldFrom + 1 + k], j)));
    else if (holes.length) probe ??= holes[holes.length >> 1];
    from = i;
    oldFrom = tie;
  }
  return { list, probe };
}

/** Hiding, showing or replacing a factory module changes one word of its line: which one, going by the sum. */
function flipped(list: string[], read: (string | null)[], sum: string): string[] | null {
  for (let i = 0; i < list.length; i++) {
    if (read[i] || isInstalled(list[i])) continue;
    for (const where of ["factory", "hidden", "replaced"]) {
      const line = list[i].replace(/ where=\w+/, ` where=${where}`);
      if (line === list[i]) continue;
      const next = [...list];
      next[i] = line;
      if (fxSum(next) === sum) return next;
    }
  }
  return null;
}

const FLIP_TRIES = 8;

export type Step = { done: string[] } | { next: number };

/**
 * What to do next to get the list with checksum `sum`: `read` so far, `old` a kept list (null: none that helps).
 * Without one: the installed modules first (they are last in the pedal's list, `installed` of them), as the app knows
 * the factory ones by itself.
 */
export function nextStep(read: (string | null)[], sum: string | undefined, installed: number, old: string[] | null): Step {
  const holes = read.flatMap((r, i) => (r ? [] : [i]));
  if (holes.length === 0) return { done: read as string[] };
  if (old && sum) {
    const { list, probe } = fill(read, old);
    if (probe != null) return { next: probe };
    const full = list as string[];
    if (fxSum(full) === sum) return { done: full };
    if (read.length - holes.length < FLIP_TRIES) {
      const next = flipped(full, read, sum);
      if (next) return { done: next };
    }
  }
  return { next: holes.find((i) => i >= read.length - installed) ?? holes[0] };
}

/* ---- in the browser ---- */

export interface KeptList {
  sum: string;
  /** The `fxinfo` lines by place; null: not read yet. */
  raws: (string | null)[];
}

const KEY = "os-web-fx-lists";
const OLD_PREFIX = "os-web-fx-cache-v3:";
/** A list for each of a few pedals. */
const KEEP = 3;

const isList = (x: unknown): x is KeptList =>
  typeof (x as KeptList)?.sum === "string" && Array.isArray((x as KeptList).raws) && (x as KeptList).raws.every((r) => r === null || typeof r === "string");

/** The kept lists, the latest first. */
export function keptLists(): KeptList[] {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (Array.isArray(stored)) return stored.filter(isList);
    // as the app kept them before: a key for each sum
    const out: KeptList[] = [];
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(OLD_PREFIX)) continue;
      const list = { sum: key.slice(OLD_PREFIX.length), raws: (JSON.parse(localStorage.getItem(key)!) as { raw: string }[]).map((m) => m.raw) };
      if (isList(list)) out.push(list);
    }
    return out;
  } catch {
    return [];
  }
}

export function keepList(list: KeptList) {
  try {
    const rest = keptLists().filter((l) => l.sum !== list.sum);
    localStorage.setItem(KEY, JSON.stringify([list, ...rest].slice(0, KEEP)));
    for (const key of Object.keys(localStorage)) if (key.startsWith(OLD_PREFIX)) localStorage.removeItem(key);
  } catch {
    // no room, or storage is off: the list is read again next time
  }
}

/** A complete kept list whose checksum works out here: one to build the new list from. */
export function usableList(lists: KeptList[]): string[] | null {
  for (const l of lists) {
    if (l.raws.every((r) => r != null) && fxSum(l.raws as string[]) === l.sum) return l.raws as string[];
  }
  return null;
}
