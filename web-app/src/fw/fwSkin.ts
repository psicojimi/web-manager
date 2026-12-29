// The skins the pedal draws its effects with (`fxskin`, firmware build 206), kept in the browser. Each is asked for
// when first shown and once per connection after that: the pedal answers "same" when the kept one is still right.

export interface KeptSkin {
  sum: string;
  /** The bytes in hex, "" none. */
  skin: string;
  art: string;
  /** The single app: the firmware and effect list it was last found right under. */
  of?: string;
}

// (a new name: the skins kept before may be another effect's, asked for by a place in an old list)
const KEY = "os-web-skins-2";

/** Whether the bytes are the ones the sum says (FNV-1a, commands.h fx_skin): a reply that lost or gained some on the
 * way isn't drawn or kept. */
export function goodSkin(k: KeptSkin): boolean {
  if (![0, 152].includes(k.skin.length) || ![0, 4480].includes(k.art.length)) return false;
  let h = 2166136261;
  const hex = k.skin + k.art;
  for (let i = 0; i < hex.length; i += 2) h = Math.imul(h ^ parseInt(hex.slice(i, i + 2), 16), 16777619);
  return String(h >>> 0) === k.sum;
}

/** `fxskin <arg> sum=<n> same` or `… skin=<hex|-> art=<hex|->`. */
export function parseSkinReply(line: string, arg: string, kept?: KeptSkin): KeptSkin | null {
  const [cmd, a, ...rest] = line.trim().split(/\s+/);
  if (cmd !== "fxskin" || a !== arg) return null;
  const kv = Object.fromEntries(rest.map((t) => t.split("=")));
  if (!kv.sum) return null;
  if (rest.includes("same")) return kept && kept.sum === kv.sum ? kept : null;
  if (kv.skin == null || kv.art == null) return null;
  const hex = (v: string) => (v === "-" ? "" : v);
  const got = { sum: kv.sum, skin: hex(kv.skin), art: hex(kv.art) };
  return goodSkin(got) ? got : null;
}

let kept: Record<string, KeptSkin> | null = null;
function all(): Record<string, KeptSkin> {
  if (!kept) {
    try {
      const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, KeptSkin>;
      // (kept before they were checked: the bad ones are fetched again)
      kept = Object.fromEntries(Object.entries(stored).filter(([, k]) => goodSkin(k)));
    } catch {
      kept = {};
    }
  }
  return kept;
}

const listeners = new Set<() => void>();
export const subscribeSkins = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const keptSkin = (key: string): KeptSkin | undefined => all()[key];

/** What the pedal's effects are now (null: it doesn't say). A skin found right under the same isn't asked about. */
let now: string | null = null;
export const skinsAre = (of: string | null) => void (now = of);

type Ask = (line: string, matchEnd: (line: string) => boolean) => Promise<string[]>;
const asked = new Set<string>();
const tries = new Map<string, number>();
const queue: [string, string][] = [];
let busy = false;
let unsupported = false;

/** The list was read again: what is shown next is checked again. */
export function recheckSkins() {
  asked.clear();
  // (installed ones are asked for by their place in the list, which an install or a delete moves: what is waiting or
  // on its way was asked with the old one)
  queue.length = 0;
  list += 1;
}
let list = 0;

/** A new connection (maybe another pedal, or new firmware): everything shown is checked again. */
export function resetSkinChecks() {
  asked.clear();
  tries.clear();
  queue.length = 0;
  now = null;
  unsupported = false;
  listeners.forEach((l) => l());
}

/** Fetch or check the skin of `key` (the module's id, or f<k>), asked for as `fxskin <arg>`; one at a time. */
export function wantSkin(key: string, arg: string, ask: Ask) {
  if (unsupported || asked.has(key)) return;
  asked.add(key);
  queue.push([key, arg]);
  void pump(ask);
}

async function pump(ask: Ask) {
  if (busy) return;
  busy = true;
  for (let next = queue.shift(); next && !unsupported; next = queue.shift()) {
    const [key, arg] = next;
    const old = all()[key];
    if (now && old?.of === now) continue;
    const asking = list;
    try {
      const mine = (l: string) => l.startsWith(`fxskin ${arg} `) || l.startsWith("err") || l.startsWith("?");
      const lines = await ask(`fxskin ${arg}${old ? ` ${old.sum}` : ""}`, mine);
      const line = lines.find(mine)?.trim();
      // a firmware without the command answers with its help
      if (line?.startsWith("?") || line?.startsWith("help")) unsupported = true;
      if (asking !== list) continue;
      const got = line ? parseSkinReply(line, arg, old) : null;
      if (got && (got !== old || (now && old.of !== now))) {
        all()[key] = now ? { ...got, of: now } : got;
        try {
          localStorage.setItem(KEY, JSON.stringify(all()));
        } catch {
          // no room, or storage is off: fetched again next time
        }
        listeners.forEach((l) => l());
      }
      // a damaged one is asked for again, a few times a connection
      if (!got && (tries.set(key, (tries.get(key) ?? 0) + 1), tries.get(key)! < 3)) asked.delete(key);
    } catch {
      asked.delete(key); // (not connected, or no answer: the next time it is shown)
    }
  }
  busy = false;
}
