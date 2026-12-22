export interface FxModuleInfo {
  index: number;
  kind?: string;
  id?: string;
  name: string;
  origin?: string;
  raw: string;
}

export interface FxListHeader {
  count: number;
  storeUsed?: number;
  storeCap?: number;
  maxBytes?: number;
  sum?: string;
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
  const name = (kv.name ?? kv.label ?? kv.id ?? `FX_${index}`).replace(/_/g, " ");
  return {
    index: Number.isFinite(index) ? index : fallbackIndex,
    kind: kv.kind ?? kv.cat ?? kv.slot,
    id: kv.id,
    name,
    origin: kv.origin ?? kv.src,
    raw: t,
  };
}
