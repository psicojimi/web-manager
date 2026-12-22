export interface FxKnobInfo {
  name: string;
  lo: number;
  hi: number;
  def: number;
  unit: number;
  taper: number;
  labels: string[];
}

export interface FxModuleInfo {
  index: number;
  num: number;
  val: number;
  kind?: string;
  kindNum?: number;
  place?: string;
  id?: string;
  name: string;
  author?: string;
  origin?: string;
  knobs: FxKnobInfo[];
  raw: string;
}

export interface FxListHeader {
  count: number;
  storeUsed?: number;
  storeCap?: number;
  maxBytes?: number;
  sum?: string;
}

function percentDecode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

function parseKnob(v: string): FxKnobInfo | null {
  const p = v.split(",");
  if (p.length < 6) return null;
  const lo = Number.parseFloat(p[1]);
  const hi = Number.parseFloat(p[2]);
  const def = Number.parseFloat(p[3]);
  const unit = Number.parseInt(p[4], 10);
  const taper = Number.parseInt(p[5], 10);
  if (![lo, hi, def].every(Number.isFinite)) return null;
  const labels = p[6] ? p[6].split(";").map(percentDecode) : [];
  return {
    name: percentDecode(p[0]),
    lo,
    hi,
    def,
    unit: Number.isFinite(unit) ? unit : 0,
    taper: Number.isFinite(taper) ? taper : 0,
    labels,
  };
}

export function parseFxList(line: string): FxListHeader | null {
  const t = line.trim();
  if (!t.startsWith("fxlist ")) return null;
  let count: number | null = null;
  let storeUsed: number | undefined;
  let storeCap: number | undefined;
  let maxBytes: number | undefined;
  let sum: string | undefined;

  for (const part of t.split(/\s+/).slice(1)) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const k = part.slice(0, eq);
    const v = part.slice(eq + 1);
    if (k === "n") {
      const n = Number.parseInt(v, 10);
      if (Number.isFinite(n) && n >= 0) count = n;
    } else if (k === "store") {
      const [u, c] = v.split("/");
      const un = Number.parseInt(u, 10);
      const cn = Number.parseInt(c, 10);
      if (Number.isFinite(un)) storeUsed = un;
      if (Number.isFinite(cn)) storeCap = cn;
    } else if (k === "max") {
      const m = Number.parseInt(v, 10);
      if (Number.isFinite(m)) maxBytes = m;
    } else if (k === "sum") {
      sum = v;
    }
  }
  if (count == null) return null;
  return { count, storeUsed, storeCap, maxBytes, sum };
}

export function parseFxInfo(line: string, fallbackIndex: number): FxModuleInfo | null {
  const t = line.trim();
  if (!t.startsWith("fxinfo ")) return null;
  const kv: Record<string, string> = {};
  for (const tok of t.split(/\s+/).slice(1)) {
    const eq = tok.indexOf("=");
    if (eq > 0) {
      kv[tok.slice(0, eq)] = tok.slice(eq + 1);
    }
  }
  const index = kv.i != null ? Number.parseInt(kv.i, 10) : fallbackIndex;
  const num = kv.num != null ? Number.parseInt(kv.num, 10) : index;
  const val = kv.val != null ? Number.parseInt(kv.val, 10) : num;
  const kindNum = kv.kind != null ? Number.parseInt(kv.kind, 10) : undefined;
  const place = kv.where;
  const nknobs = kv.knobs != null ? Number.parseInt(kv.knobs, 10) : 0;
  const knobs: FxKnobInfo[] = [];
  for (let j = 0; j < Math.min(nknobs, 16); j++) {
    const kRaw = kv[`k${j}`];
    if (!kRaw) continue;
    const parsed = parseKnob(kRaw);
    if (parsed) knobs.push(parsed);
  }
  const name = kv.name
    ? percentDecode(kv.name)
    : kv.id
      ? percentDecode(kv.id)
      : `FX ${index}`;
  return {
    index: Number.isFinite(index) ? index : fallbackIndex,
    num: Number.isFinite(num) ? num : fallbackIndex,
    val: Number.isFinite(val) ? val : Number.isFinite(num) ? num : fallbackIndex,
    kind: kv.kind,
    kindNum: Number.isFinite(kindNum) ? kindNum : undefined,
    place,
    id: kv.id ? percentDecode(kv.id) : undefined,
    name,
    author: kv.author ? percentDecode(kv.author) : undefined,
    origin: place ?? kv.origin ?? kv.src,
    knobs,
    raw: t,
  };
}
