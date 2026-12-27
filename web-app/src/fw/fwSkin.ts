// The skins the pedal draws its effects with (`fxskin`, firmware build 206), kept in the browser. Each is asked for
// when first shown and once per connection after that: the pedal answers "same" when the kept one is still right.

export interface KeptSkin {
  sum: string;
  /** The bytes in hex, "" none. */
  skin: string;
  art: string;
}

const KEY = "os-web-skins";

/** `fxskin <arg> sum=<n> same` or `… skin=<hex|-> art=<hex|->`. */
export function parseSkinReply(line: string, arg: string, kept?: KeptSkin): KeptSkin | null {
  const [cmd, a, ...rest] = line.trim().split(/\s+/);
  if (cmd !== "fxskin" || a !== arg) return null;
  const kv = Object.fromEntries(rest.map((t) => t.split("=")));
  if (!kv.sum) return null;
  if (rest.includes("same")) return kept && kept.sum === kv.sum ? kept : null;
  if (kv.skin == null || kv.art == null) return null;
  const hex = (v: string) => (v === "-" ? "" : v);
  return { sum: kv.sum, skin: hex(kv.skin), art: hex(kv.art) };
}

let kept: Record<string, KeptSkin> | null = null;
function all(): Record<string, KeptSkin> {
  if (!kept) {
    try {
      kept = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, KeptSkin>;
    } catch {
      kept = {};
    }
  }
  return kept;
}

const listeners = new Set<() => void>();
export const subscribeSkins = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
export const keptSkin = (key: string): KeptSkin | undefined => all()[key];

type Ask = (line: string, matchEnd: (line: string) => boolean) => Promise<string[]>;
const asked = new Set<string>();
const queue: [string, string][] = [];
let busy = false;
let unsupported = false;

/** The list was read again: what is shown next is checked again. */
export const recheckSkins = () => asked.clear();

/** A new connection (maybe another pedal, or new firmware): everything shown is checked again. */
export function resetSkinChecks() {
  asked.clear();
  queue.length = 0;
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
    try {
      const mine = (l: string) => l.startsWith(`fxskin ${arg} `) || l.startsWith("err") || l.startsWith("?");
      const lines = await ask(`fxskin ${arg}${old ? ` ${old.sum}` : ""}`, mine);
      const line = lines.find(mine)?.trim();
      // a firmware without the command answers with its help
      if (line?.startsWith("?") || line?.startsWith("help")) unsupported = true;
      const got = line ? parseSkinReply(line, arg, old) : null;
      if (got && got !== old) {
        all()[key] = got;
        try {
          localStorage.setItem(KEY, JSON.stringify(all()));
        } catch {
          // no room, or storage is off: fetched again next time
        }
        listeners.forEach((l) => l());
      }
      if (!got) asked.delete(key);
    } catch {
      asked.delete(key); // (not connected, or no answer: the next time it is shown)
    }
  }
  busy = false;
}
